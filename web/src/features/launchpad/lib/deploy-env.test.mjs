import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { checkDeployEnv } from "./deploy-env.ts";

const KIT = `0x${"ab".repeat(20)}`;
const ZERODEV_PROJECT = "b5486fa4-e3d9-450b-8428-646e757c10f6";
const SEPOLIA = {
  VITE_LAUNCHPAD_CHAIN_ID: "11155111",
  VITE_CHAIN_RPC_URL: "https://sepolia.example/v2/read-only",
  VITE_CONTRIBUTOR_KITS: JSON.stringify({ 11155111: KIT }),
  VITE_HISTORY_FROM_BLOCKS: JSON.stringify({ 11155111: 7654321 }),
};

test("no settings: the social app on Sepolia, with nothing on chain", () => {
  const { problems, summary } = checkDeployEnv({});
  assert.deepEqual(problems, []);
  assert.ok(
    summary.includes("Network: Sepolia (11155111)"),
    summary.join("\n"),
  );
  assert.ok(summary.includes("Contributor projects: off"));
  assert.ok(summary.some((line) => line.startsWith("Chain node: none")));
});

test("a contributor-only Sepolia build passes and says what it offers", () => {
  const { problems, summary } = checkDeployEnv(SEPOLIA);
  assert.deepEqual(problems, []);
  assert.ok(
    summary.includes(
      `Contributor projects: on (kit ${KIT}, history from block 7654321)`,
    ),
    summary.join("\n"),
  );
  assert.ok(summary.includes("Test raises: off"));
  assert.ok(summary.includes("Chain node: sepolia.example"));
});

test("bounties on work areas are off by default, on with an address, refused with a bad one", () => {
  assert.ok(
    checkDeployEnv(SEPOLIA).summary.includes("Bounties on work areas: off"),
  );
  const BOUNTY = `0x${"cd".repeat(20)}`;
  const on = checkDeployEnv({
    ...SEPOLIA,
    VITE_WORK_BOUNTIES: JSON.stringify({ 11155111: BOUNTY }),
  });
  assert.deepEqual(on.problems, []);
  assert.ok(on.summary.includes(`Bounties on work areas: on (${BOUNTY})`));
  const elsewhere = checkDeployEnv({
    ...SEPOLIA,
    VITE_WORK_BOUNTIES: JSON.stringify({ 31337: BOUNTY }),
  });
  assert.ok(
    elsewhere.problems.some((p) =>
      p.startsWith("VITE_WORK_BOUNTIES names no valid address"),
    ),
  );
});

test("bounties on posts are off by default, on with an address and a node, refused otherwise", () => {
  assert.ok(checkDeployEnv(SEPOLIA).summary.includes("Bounties on posts: off"));
  const POSTS = `0x${"ef".repeat(20)}`;
  const on = checkDeployEnv({
    ...SEPOLIA,
    VITE_OPEN_BOUNTIES: JSON.stringify({ 11155111: POSTS }),
  });
  assert.deepEqual(on.problems, []);
  assert.ok(on.summary.includes(`Bounties on posts: on (${POSTS})`));
  const noNode = checkDeployEnv({
    VITE_OPEN_BOUNTIES: JSON.stringify({ 11155111: POSTS }),
  });
  assert.ok(
    noNode.problems.some((p) =>
      p.startsWith("VITE_OPEN_BOUNTIES is named but"),
    ),
  );
  const elsewhere = checkDeployEnv({
    ...SEPOLIA,
    VITE_OPEN_BOUNTIES: JSON.stringify({ 31337: POSTS }),
  });
  assert.ok(
    elsewhere.problems.some((p) =>
      p.startsWith("VITE_OPEN_BOUNTIES names no valid address"),
    ),
  );
});

test("CREATE is off by default, on with its token and faucet, refused when the faucet has no token", () => {
  assert.ok(checkDeployEnv(SEPOLIA).summary.includes("CREATE: off"));
  const TOKEN = `0x${"c7".repeat(20)}`;
  const FAUCET = `0x${"fa".repeat(20)}`;
  const on = checkDeployEnv({
    ...SEPOLIA,
    VITE_CREATE_TOKENS: JSON.stringify({ 11155111: TOKEN }),
    VITE_CREATE_FAUCETS: JSON.stringify({ 11155111: FAUCET }),
  });
  assert.deepEqual(on.problems, []);
  assert.ok(on.summary.includes(`CREATE: on (${TOKEN}, faucet ${FAUCET})`));
  const faucetOnly = checkDeployEnv({
    ...SEPOLIA,
    VITE_CREATE_FAUCETS: JSON.stringify({ 11155111: FAUCET }),
  });
  assert.ok(
    faucetOnly.problems.some((p) =>
      p.startsWith("VITE_CREATE_FAUCETS is named but VITE_CREATE_TOKENS"),
    ),
  );
});

test("the court is off by default, on with its address, refused without CREATE", () => {
  assert.ok(checkDeployEnv(SEPOLIA).summary.includes("Court: off"));
  const COURT = `0x${"c0".repeat(20)}`;
  const TOKEN = `0x${"c7".repeat(20)}`;
  const on = checkDeployEnv({
    ...SEPOLIA,
    VITE_COURTS: JSON.stringify({ 11155111: COURT }),
    VITE_CREATE_TOKENS: JSON.stringify({ 11155111: TOKEN }),
  });
  assert.deepEqual(on.problems, []);
  assert.ok(on.summary.includes(`Court: on (${COURT})`));
  const alone = checkDeployEnv({
    ...SEPOLIA,
    VITE_COURTS: JSON.stringify({ 11155111: COURT }),
  });
  assert.ok(
    alone.problems.some((p) =>
      p.startsWith("VITE_COURTS is named but VITE_CREATE_TOKENS"),
    ),
  );
});

test("remix bonds need the court", () => {
  const BONDS = `0x${"b0".repeat(20)}`;
  assert.ok(checkDeployEnv(SEPOLIA).summary.includes("Remix bonds: off"));
  const alone = checkDeployEnv({
    ...SEPOLIA,
    VITE_REMIX_BONDS: JSON.stringify({ 11155111: BONDS }),
  });
  assert.ok(
    alone.problems.some((p) =>
      p.startsWith("VITE_REMIX_BONDS is named but VITE_COURTS"),
    ),
  );
});

test("a kit without a chain node or a history start is refused", () => {
  const noNode = checkDeployEnv({ ...SEPOLIA, VITE_CHAIN_RPC_URL: "" });
  assert.ok(
    noNode.problems.some((p) => p.includes("VITE_CHAIN_RPC_URL is not")),
  );
  const noHistory = checkDeployEnv({
    ...SEPOLIA,
    VITE_HISTORY_FROM_BLOCKS: "",
  });
  assert.ok(
    noHistory.problems.some((p) => p.includes("VITE_HISTORY_FROM_BLOCKS")),
  );
  // A kit for another chain is no kit for this one.
  const elsewhere = checkDeployEnv({
    ...SEPOLIA,
    VITE_CONTRIBUTOR_KITS: JSON.stringify({ 31337: KIT }),
  });
  assert.ok(
    elsewhere.problems.some((p) => p.includes("names no valid address")),
  );
});

test("mainnet, a local chain, a local node and local-only settings are refused", () => {
  const cases = [
    [{ VITE_ENABLE_MAINNET: "true" }, "VITE_ENABLE_MAINNET"],
    [{ VITE_LAUNCHPAD_CHAIN_ID: "31337" }, "31337"],
    [{ VITE_LAUNCHPAD_CHAIN_ID: "1" }, "VITE_LAUNCHPAD_CHAIN_ID=1"],
    [{ VITE_CHAIN_RPC_URL: "http://127.0.0.1:8545" }, "VITE_CHAIN_RPC_URL"],
    [{ VITE_CHAIN_RPC_URL: "https://localhost:8545" }, "this machine"],
    [{ VITE_LOCAL_USDC: KIT }, "VITE_LOCAL_USDC"],
    [
      { VITE_ERROR_REPORT_URL: "http://errors.example" },
      "VITE_ERROR_REPORT_URL",
    ],
  ];
  for (const [env, expected] of cases) {
    const { problems } = checkDeployEnv(env);
    assert.ok(
      problems.some((p) => p.includes(expected)),
      `${JSON.stringify(env)}: ${problems.join(" | ")}`,
    );
  }
});

test("sponsored gas needs its project and the app's own network", () => {
  assert.deepEqual(
    checkDeployEnv({
      ...SEPOLIA,
      VITE_ZERODEV_PROJECT_ID: ZERODEV_PROJECT,
      VITE_ZERODEV_CHAIN_ID: "11155111",
    }).problems,
    [],
  );
  assert.ok(
    checkDeployEnv({ VITE_ZERODEV_PROJECT_ID: "p" }).problems.some((p) =>
      p.includes("without VITE_ZERODEV_CHAIN_ID"),
    ),
  );
  assert.ok(
    checkDeployEnv({
      VITE_ZERODEV_PROJECT_ID: "p",
      VITE_ZERODEV_CHAIN_ID: "84532",
    }).problems.some((p) => p.includes("but the app's network is 11155111")),
  );
});

/** What the hosted image builds with: the Dockerfile sets VITE_CONTRIBUTOR_ONLY=1 itself. */
const PILOT = {
  ...SEPOLIA,
  VITE_CONTRIBUTOR_ONLY: "1",
  VITE_ZERODEV_PROJECT_ID: ZERODEV_PROJECT,
  VITE_ZERODEV_CHAIN_ID: "11155111",
};

test("the contributor-only image passes with its paid gas set, and is refused without it", () => {
  assert.deepEqual(checkDeployEnv(PILOT).problems, []);
  assert.ok(
    checkDeployEnv(PILOT).summary.includes(
      "Passkey accounts with paid gas: on",
    ),
  );
  // One of the two missing is said once, by the setting that is missing; neither set says what the image needs.
  for (const missing of ["VITE_ZERODEV_PROJECT_ID", "VITE_ZERODEV_CHAIN_ID"]) {
    const { problems } = checkDeployEnv({ ...PILOT, [missing]: "" });
    const zerodev = problems.filter((p) => p.includes("VITE_ZERODEV_"));
    assert.equal(zerodev.length, 1, `${missing}: ${problems.join(" | ")}`);
    assert.match(zerodev[0], new RegExp(`without ${missing}`));
  }
  const neither = checkDeployEnv({
    ...PILOT,
    VITE_ZERODEV_PROJECT_ID: "",
    VITE_ZERODEV_CHAIN_ID: "",
  }).problems;
  assert.deepEqual(neither, [
    "Contributor projects are on, but VITE_ZERODEV_PROJECT_ID and VITE_ZERODEV_CHAIN_ID are not set: in the contributor-only image every step is sent from a passkey account whose fees ZeroDev pays.",
  ]);
  // A build of your own (not contributor-only) may still leave paid gas off: people bring a wallet.
  assert.deepEqual(
    checkDeployEnv({
      ...PILOT,
      VITE_CONTRIBUTOR_ONLY: "",
      VITE_ZERODEV_PROJECT_ID: "",
      VITE_ZERODEV_CHAIN_ID: "",
    }).problems,
    [],
  );
});

test("a CHANGE_ME placeholder left in any build setting stops the build, naming the setting", () => {
  const left = checkDeployEnv({
    ...PILOT,
    VITE_ZERODEV_PROJECT_ID: "CHANGE_ME_your_ZeroDev_project_id",
    VITE_BUNDLER_URL: "CHANGE_ME_its_bundler_URL",
    VITE_CHAIN_RPC_URL:
      "CHANGE_ME_a_read_only_Sepolia_node_for_the_page_that_allows_wide_log_ranges",
  });
  for (const name of [
    "VITE_ZERODEV_PROJECT_ID",
    "VITE_BUNDLER_URL",
    "VITE_CHAIN_RPC_URL",
  ]) {
    assert.ok(
      left.problems.includes(
        `${name} still holds a CHANGE_ME placeholder: put the real value in .env, then build again.`,
      ),
      `${name}: ${left.problems.join(" | ")}`,
    );
  }
  // Server settings are not the page's: the build does not judge them.
  assert.deepEqual(
    checkDeployEnv({ ...PILOT, BUZZ_EVM_RPC_URL: "CHANGE_ME_x" }).problems,
    [],
  );
});

test("a ZeroDev project id must look like one", () => {
  for (const bad of ["p", "https://rpc.zerodev.app/api/v3/x", "not-a-uuid"]) {
    assert.ok(
      checkDeployEnv({ ...PILOT, VITE_ZERODEV_PROJECT_ID: bad }).problems.some(
        (p) =>
          p.startsWith("VITE_ZERODEV_PROJECT_ID is not a ZeroDev project id"),
      ),
      bad,
    );
  }
});

test("contributor projects without error reports build, with a warning; with them, or without the kit, no warning", () => {
  const without = checkDeployEnv(PILOT);
  assert.deepEqual(without.problems, []);
  assert.equal(without.warnings.length, 1, without.warnings.join(" | "));
  assert.match(without.warnings[0], /VITE_ERROR_REPORT_URL is not set/);
  assert.deepEqual(
    checkDeployEnv({
      ...PILOT,
      VITE_ERROR_REPORT_URL: "https://errors.example/report",
    }).warnings,
    [],
  );
  assert.deepEqual(checkDeployEnv({ VITE_CONTRIBUTOR_ONLY: "1" }).warnings, []);
});

test("the paid-gas line says what the build really asks of people", () => {
  const line = (env) =>
    checkDeployEnv(env).summary.find((l) => l.startsWith("Passkey accounts"));
  // The contributor-only image never asks anyone for a wallet or test gas.
  assert.equal(
    line({ VITE_CONTRIBUTOR_ONLY: "1" }),
    "Passkey accounts with paid gas: off (not needed: contributor projects are off)",
  );
  assert.equal(
    line({
      ...PILOT,
      VITE_ZERODEV_PROJECT_ID: "",
      VITE_ZERODEV_CHAIN_ID: "",
    }),
    "Passkey accounts with paid gas: off",
  );
  // A build of your own may leave it to people's own wallets.
  assert.equal(
    line(SEPOLIA),
    "Passkey accounts with paid gas: off (people bring a wallet and test gas)",
  );
});

const MARKET_FACTORY = `0x${"3a".repeat(20)}`;
const TRIAL = {
  ...SEPOLIA,
  VITE_SECONDARY_MARKET_FACTORY: JSON.stringify({ 11155111: MARKET_FACTORY }),
  VITE_TRADING_TRIAL: "1",
};

test("trading is off by default and says so; the build passes without any trading setting", () => {
  for (const env of [{}, SEPOLIA, { VITE_CONTRIBUTOR_ONLY: "1" }]) {
    const { problems, summary } = checkDeployEnv(env);
    assert.deepEqual(problems, []);
    assert.ok(summary.includes("Trading: off"), summary.join("\n"));
    assert.ok(!summary.includes("Trading: on"));
  }
});

test("a named market factory with the trial switch, a node and the contributor kit passes and says 'Trading: on'", () => {
  const { problems, summary } = checkDeployEnv(TRIAL);
  assert.deepEqual(problems, []);
  assert.ok(summary.includes("Trading: on"), summary.join("\n"));
});

test("a market factory without the trial switch is refused, so a half-copied setting cannot show a 'not set up' card", () => {
  const { problems } = checkDeployEnv({ ...TRIAL, VITE_TRADING_TRIAL: "" });
  assert.ok(
    problems.some((p) =>
      p.startsWith(
        "VITE_SECONDARY_MARKET_FACTORY is named but VITE_TRADING_TRIAL",
      ),
    ),
    problems.join("\n"),
  );
  // Only the exact value 1 turns it on.
  const yes = checkDeployEnv({ ...TRIAL, VITE_TRADING_TRIAL: "yes" });
  assert.ok(
    yes.problems.some((p) => p.startsWith("VITE_TRADING_TRIAL must be 1")),
  );
});

test("the trial switch without a market factory is refused", () => {
  const { problems } = checkDeployEnv({ ...SEPOLIA, VITE_TRADING_TRIAL: "1" });
  assert.ok(
    problems.some((p) =>
      p.startsWith(
        "VITE_TRADING_TRIAL is set but VITE_SECONDARY_MARKET_FACTORY",
      ),
    ),
    problems.join("\n"),
  );
});

test("a market factory needs a chain node and a contributor kit", () => {
  const noNode = checkDeployEnv({ ...TRIAL, VITE_CHAIN_RPC_URL: "" });
  assert.ok(
    noNode.problems.some((p) =>
      p.startsWith(
        "VITE_SECONDARY_MARKET_FACTORY is named but VITE_CHAIN_RPC_URL",
      ),
    ),
    noNode.problems.join("\n"),
  );
  const noKit = checkDeployEnv({ ...TRIAL, VITE_CONTRIBUTOR_KITS: "" });
  assert.ok(
    noKit.problems.some((p) =>
      p.startsWith(
        "VITE_SECONDARY_MARKET_FACTORY is named but VITE_CONTRIBUTOR_KITS",
      ),
    ),
    noKit.problems.join("\n"),
  );
});

test("a market factory for another network than the build's is refused", () => {
  const { problems } = checkDeployEnv({
    ...TRIAL,
    VITE_SECONDARY_MARKET_FACTORY: JSON.stringify({ 31337: MARKET_FACTORY }),
  });
  assert.ok(
    problems.some((p) =>
      p.startsWith("VITE_SECONDARY_MARKET_FACTORY names no valid address"),
    ),
    problems.join("\n"),
  );
});

test("the free test token is off by default, tolerated with an address, refused with a bad one", () => {
  const TOKEN = `0x${"7e".repeat(20)}`;
  assert.ok(checkDeployEnv(TRIAL).summary.includes("Free test token: off"));
  const on = checkDeployEnv({
    ...TRIAL,
    VITE_TEST_QUOTE_TOKENS: JSON.stringify({ 11155111: TOKEN }),
  });
  assert.deepEqual(on.problems, []);
  assert.ok(
    on.summary.includes(`Free test token: on (${TOKEN})`),
    on.summary.join("\n"),
  );
  const elsewhere = checkDeployEnv({
    ...TRIAL,
    VITE_TEST_QUOTE_TOKENS: JSON.stringify({ 31337: TOKEN }),
  });
  assert.ok(
    elsewhere.problems.some((p) =>
      p.startsWith("VITE_TEST_QUOTE_TOKENS names no valid address"),
    ),
  );
  // It is only ever used on a trading card: named without trading, it is harmless and builds.
  const alone = checkDeployEnv({
    ...SEPOLIA,
    VITE_TEST_QUOTE_TOKENS: JSON.stringify({ 11155111: TOKEN }),
  });
  assert.deepEqual(alone.problems, []);
});

test("the build check script reads the trading settings from the environment it is given", async () => {
  const { spawnSync } = await import("node:child_process");
  const run = (env) =>
    spawnSync(
      process.execPath,
      [
        "--experimental-strip-types",
        fileURLToPath(
          new URL("../../../../scripts/check-deploy-env.mjs", import.meta.url),
        ),
      ],
      { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" },
    );
  const ok = run(TRIAL);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Trading: on/);
  const bad = run({ ...TRIAL, VITE_TRADING_TRIAL: "" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /VITE_TRADING_TRIAL/);
});

// ---- investing: one switch, three addresses (lib/investing-offered.ts) ---------------------------------------------

const POOL_FACTORY = `0x${"b1".repeat(20)}`;
const KIT_V3 = `0x${"b2".repeat(20)}`;
const BACKING_TOKEN = `0x${"b3".repeat(20)}`;
const INVESTING = {
  ...SEPOLIA,
  VITE_INVESTING: "1",
  VITE_BACKING_POOL_FACTORY: JSON.stringify({ 11155111: POOL_FACTORY }),
  VITE_CONTRIBUTOR_KIT_V3: JSON.stringify({ 11155111: KIT_V3 }),
  VITE_BACKING_QUOTE_TOKEN: JSON.stringify({ 11155111: BACKING_TOKEN }),
};

test("investing is off by default and the summary says so", () => {
  const { problems, summary } = checkDeployEnv(SEPOLIA);
  assert.deepEqual(problems, []);
  assert.ok(summary.includes("Investing: off"), summary.join("\n"));
});

test("a whole investing block passes and the summary names every address", () => {
  const { problems, summary } = checkDeployEnv(INVESTING);
  assert.deepEqual(problems, []);
  assert.ok(
    summary.includes(
      `Investing: on (pool factory ${POOL_FACTORY}, pool kit ${KIT_V3}, backing token ${BACKING_TOKEN})`,
    ),
    summary.join("\n"),
  );
});

test("investing on with an address missing stops the build and names it", () => {
  for (const name of [
    "VITE_BACKING_POOL_FACTORY",
    "VITE_CONTRIBUTOR_KIT_V3",
    "VITE_BACKING_QUOTE_TOKEN",
  ]) {
    const env = { ...INVESTING };
    delete env[name];
    const { problems } = checkDeployEnv(env);
    assert.ok(
      problems.some((p) =>
        p.startsWith(`VITE_INVESTING is 1 but ${name} is not set`),
      ),
      `${name}: ${problems.join(" | ")}`,
    );
  }
});

test("investing on needs a chain node and a history block", () => {
  const noNode = { ...INVESTING };
  delete noNode.VITE_CHAIN_RPC_URL;
  assert.ok(
    checkDeployEnv(noNode).problems.some((p) =>
      p.startsWith("VITE_INVESTING is 1 but VITE_CHAIN_RPC_URL is not"),
    ),
  );
  const noBlock = { ...INVESTING };
  delete noBlock.VITE_HISTORY_FROM_BLOCKS;
  assert.ok(
    checkDeployEnv(noBlock).problems.some((p) =>
      p.startsWith(
        "VITE_INVESTING is 1 but VITE_HISTORY_FROM_BLOCKS has no block",
      ),
    ),
  );
});

test("an address for another network than the build's is refused, not read as absent", () => {
  const { problems } = checkDeployEnv({
    ...INVESTING,
    VITE_BACKING_POOL_FACTORY: JSON.stringify({ 31337: POOL_FACTORY }),
  });
  assert.ok(
    problems.some((p) =>
      p.startsWith("VITE_BACKING_POOL_FACTORY names no valid address"),
    ),
    problems.join(" | "),
  );
});

test("an address without the switch is refused: the page would show nothing", () => {
  for (const name of [
    "VITE_BACKING_POOL_FACTORY",
    "VITE_CONTRIBUTOR_KIT_V3",
    "VITE_BACKING_QUOTE_TOKEN",
  ]) {
    const env = { ...INVESTING };
    delete env.VITE_INVESTING;
    const { problems } = checkDeployEnv(env);
    assert.ok(
      problems.some((p) =>
        p.startsWith(`${name} is named but VITE_INVESTING is not set to 1`),
      ),
      `${name}: ${problems.join(" | ")}`,
    );
  }
});

test("the switch must be exactly 1, and a CHANGE_ME placeholder stops the build", () => {
  assert.ok(
    checkDeployEnv({ ...INVESTING, VITE_INVESTING: "yes" }).problems.some((p) =>
      p.startsWith("VITE_INVESTING must be 1"),
    ),
  );
  assert.ok(
    checkDeployEnv({
      ...INVESTING,
      VITE_BACKING_POOL_FACTORY: "CHANGE_ME_pool_factory",
    }).problems.some((p) =>
      p.startsWith("VITE_BACKING_POOL_FACTORY still holds a CHANGE_ME"),
    ),
  );
});

test("investing works in the contributor-only build, which is how the hosted image builds it", () => {
  const { problems } = checkDeployEnv({
    ...INVESTING,
    VITE_CONTRIBUTOR_ONLY: "1",
    VITE_ZERODEV_PROJECT_ID: ZERODEV_PROJECT,
    VITE_ZERODEV_CHAIN_ID: "11155111",
  });
  assert.deepEqual(problems, []);
});

// ---- the pot's network: a chain id and a Launcher, a node to read them from (features/pot/lib/pot-network.ts) -------

const LAUNCHER = `0x${"C1".repeat(20)}`;
const DOLLAR = `0x${"c2".repeat(20)}`;
const POT = {
  VITE_CREATON_CHAIN_ID: "11155111",
  VITE_CREATON_LAUNCHER: LAUNCHER,
  VITE_CREATON_DOLLAR: DOLLAR,
  VITE_CREATON_RPC_URL: "https://pot-node.example/read-only",
};
const refusedFor = (env, words) => {
  const { problems } = checkDeployEnv(env);
  assert.ok(
    problems.some((p) => p.includes(words)),
    `${JSON.stringify(env)}: ${problems.join(" | ") || "no problem"}`,
  );
};

test("the pot is off by default and the summary says so", () => {
  const { problems, summary } = checkDeployEnv(SEPOLIA);
  assert.deepEqual(problems, []);
  assert.ok(
    summary.includes("Pot (backing with play money): off"),
    summary.join("\n"),
  );
});

test("a whole pot network passes, beside the app's own settings or alone, and the summary names it", () => {
  for (const env of [POT, { ...SEPOLIA, ...POT }]) {
    const { problems, summary } = checkDeployEnv(env);
    assert.deepEqual(problems, [], JSON.stringify(env));
    assert.ok(
      summary.includes(
        `Pot (backing with play money): on (Sepolia (11155111), Launcher ${LAUNCHER.toLowerCase()}, dollar ${DOLLAR}, node pot-node.example)`,
      ),
      summary.join("\n"),
    );
  }
});

test("a pot network by halves is refused, naming the half that is missing", () => {
  refusedFor(
    { ...POT, VITE_CREATON_CHAIN_ID: "" },
    "VITE_CREATON_LAUNCHER is set without VITE_CREATON_CHAIN_ID",
  );
  refusedFor(
    { ...POT, VITE_CREATON_LAUNCHER: undefined },
    "VITE_CREATON_CHAIN_ID is set without VITE_CREATON_LAUNCHER",
  );
  refusedFor(
    { VITE_CREATON_DOLLAR: DOLLAR },
    "VITE_CREATON_DOLLAR is set without VITE_CREATON_CHAIN_ID and VITE_CREATON_LAUNCHER",
  );
  // The summary never says "on" for a half.
  for (const half of [
    { ...POT, VITE_CREATON_CHAIN_ID: "" },
    { ...POT, VITE_CREATON_LAUNCHER: "" },
  ]) {
    assert.ok(
      checkDeployEnv(half).summary.includes(
        "Pot (backing with play money): off",
      ),
    );
  }
});

test("a pot setting the page could not read is refused, not built as no pot", () => {
  refusedFor(
    { ...POT, VITE_CREATON_CHAIN_ID: "sepolia" },
    "VITE_CREATON_CHAIN_ID=sepolia is not a network number",
  );
  refusedFor(
    { ...POT, VITE_CREATON_LAUNCHER: "0x1234" },
    "VITE_CREATON_LAUNCHER is not an address",
  );
  refusedFor(
    { ...POT, VITE_CREATON_DOLLAR: "0xnope" },
    "VITE_CREATON_DOLLAR is not an address",
  );
  refusedFor(
    { ...POT, VITE_CREATON_LAUNCHER: "CHANGE_ME_the_launcher" },
    "VITE_CREATON_LAUNCHER still holds a CHANGE_ME placeholder",
  );
});

test("a pot on another network than passkey accounts is refused; on the same one it passes", () => {
  const passkeys = {
    ...SEPOLIA,
    VITE_ZERODEV_PROJECT_ID: ZERODEV_PROJECT,
    VITE_ZERODEV_CHAIN_ID: "11155111",
  };
  assert.deepEqual(checkDeployEnv({ ...passkeys, ...POT }).problems, []);
  // Base Sepolia stands in for "another network" here and below. It is refused as a pot network in its own right (the
  // play dollar does not live there, see the next test), and no other network a hosted pot may be on exists to stand in;
  // the sentence about passkey accounts is said as well.
  refusedFor(
    { ...passkeys, ...POT, VITE_CREATON_CHAIN_ID: "84532" },
    "VITE_CREATON_CHAIN_ID is 84532, but passkey accounts are on network 11155111",
  );
  // Passkey accounts on another network than a Sepolia pot: the pot's network is fine, the accounts could not act.
  const elsewhere = checkDeployEnv({
    ...POT,
    VITE_LAUNCHPAD_CHAIN_ID: "84532",
    VITE_CHAIN_RPC_URL: "https://base-sepolia.example",
    VITE_ZERODEV_PROJECT_ID: ZERODEV_PROJECT,
    VITE_ZERODEV_CHAIN_ID: "84532",
  });
  assert.deepEqual(elsewhere.problems, [
    "VITE_CREATON_CHAIN_ID is 11155111, but passkey accounts are on network 84532 (VITE_ZERODEV_CHAIN_ID): they could not act on a pot.",
  ]);
});

test("a pot on a network where its money is not play money is refused: a main network, or any the play dollar is not on", () => {
  // A real token as the dollar and a Launcher that could well be deployed there: the build is still refused.
  const usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
  for (const chain of ["1", "8453", "10", "137", "84532"]) {
    for (const base of [POT, { ...SEPOLIA, ...POT }]) {
      const env = {
        ...base,
        VITE_CREATON_CHAIN_ID: chain,
        VITE_CREATON_DOLLAR: usdc,
      };
      const { problems, summary } = checkDeployEnv(env);
      assert.deepEqual(
        problems.filter((p) => p.startsWith("VITE_CREATON_CHAIN_ID=")),
        [
          `VITE_CREATON_CHAIN_ID=${chain} is not a test network the pot's play money runs on: a hosted build offers the pot on Sepolia (11155111) or Robinhood's test network (46630) only, until the contracts are audited.`,
        ],
        chain,
      );
      // A build that is stopped never prints a play-money line for the network it was stopped for.
      assert.ok(
        summary.includes("Pot (backing with play money): off"),
        summary.join("\n"),
      );
      assert.ok(!summary.some((line) => line.includes("play money): on")));
    }
  }
  // Sepolia, where the play dollar lives, still passes with nothing to say.
  assert.deepEqual(checkDeployEnv({ ...SEPOLIA, ...POT }).problems, []);
});

test("a pot on Robinhood's test network passes and is named by its own name; its main network (4663) is refused", () => {
  const robinhood = { ...POT, VITE_CREATON_CHAIN_ID: "46630" };
  const { problems, summary } = checkDeployEnv(robinhood);
  assert.deepEqual(problems, []);
  assert.ok(
    summary.some((line) =>
      line.startsWith(
        "Pot (backing with play money): on (Robinhood testnet (46630)",
      ),
    ),
    summary.join("\n"),
  );
  refusedFor(
    { ...POT, VITE_CREATON_CHAIN_ID: "4663" },
    "VITE_CREATON_CHAIN_ID=4663 is not a test network the pot's play money runs on",
  );
});

test("a pot's chain id is plain digits: a form a parser reads and a person mistypes is refused", () => {
  // Number() reads all of these: 1, 1000, 11155111 (twice) and 31337.
  for (const typed of ["0x1", "1e3", "0xaa36a7", "11155111.0", "031337"]) {
    const { problems, summary } = checkDeployEnv({
      ...POT,
      VITE_CREATON_CHAIN_ID: typed,
    });
    assert.deepEqual(
      problems,
      [`VITE_CREATON_CHAIN_ID=${typed} is not a network number.`],
      typed,
    );
    assert.ok(summary.includes("Pot (backing with play money): off"), typed);
  }
});

test("a Launcher with no node address for its network is refused", () => {
  const noNode = { ...POT, VITE_CREATON_RPC_URL: undefined };
  refusedFor(
    noNode,
    "VITE_CREATON_LAUNCHER is named but the page has no node address for Sepolia (11155111): set VITE_CREATON_RPC_URL or VITE_CHAIN_RPC_URL",
  );
  // The app's own node serves the pot when the app's network is the pot's.
  const shared = checkDeployEnv({ ...SEPOLIA, ...noNode });
  assert.deepEqual(shared.problems, []);
  assert.ok(
    shared.summary.some(
      (line) =>
        line.startsWith("Pot (backing with play money): on") &&
        line.endsWith("node sepolia.example)"),
    ),
    shared.summary.join("\n"),
  );
  // It does not when the pot is on another network: that node's figures would be another chain's.
  refusedFor(
    { ...SEPOLIA, ...noNode, VITE_CREATON_CHAIN_ID: "84532" },
    "the page has no node address for Base Sepolia (84532): set VITE_CREATON_RPC_URL (VITE_CHAIN_RPC_URL is for Sepolia)",
  );
});

test("the pot's node must be one a visitor's browser can reach, and its network not a local one", () => {
  refusedFor(
    { ...POT, VITE_CREATON_RPC_URL: "http://127.0.0.1:8545" },
    "VITE_CREATON_RPC_URL must be an https address",
  );
  refusedFor(
    { ...POT, VITE_CREATON_RPC_URL: "https://localhost:8545" },
    "VITE_CREATON_RPC_URL points at this machine",
  );
  refusedFor(
    { ...POT, VITE_CREATON_CHAIN_ID: "31337" },
    "The pot's network is a local chain (31337)",
  );
  // The local chain has its own sentence, and only that one.
  assert.equal(
    checkDeployEnv({ ...POT, VITE_CREATON_CHAIN_ID: "31337" }).problems.length,
    1,
  );
});

test("the pot's node address carries no key, name or password: every setting is public in the page", () => {
  const key =
    "VITE_CREATON_RPC_URL carries a key in its address, and every setting is public in the page: put the key in a proxy and name the proxy.";
  for (const address of [
    "https://node.example/v1?apikey=abc123",
    "https://node.example/v1?network=sepolia&token=x",
    "https://node.example/?API_KEY=abc",
    "https://node.example/?auth=abc",
    "https://node.example/?client_secret=abc",
  ]) {
    const { problems, summary } = checkDeployEnv({
      ...POT,
      VITE_CREATON_RPC_URL: address,
    });
    assert.deepEqual(problems, [key], address);
    // A refused node is never named as the pot's.
    assert.ok(summary.includes("Pot (backing with play money): off"), address);
  }
  for (const address of [
    "https://user:secret@node.example/",
    "https://user@node.example/",
  ]) {
    assert.deepEqual(
      checkDeployEnv({ ...POT, VITE_CREATON_RPC_URL: address }).problems,
      [
        "VITE_CREATON_RPC_URL must be an address with no name or password in it.",
      ],
      address,
    );
  }
  // A plain address, a path and a parameter that is no key all pass.
  for (const address of [
    "https://pot-node.example/read-only",
    "https://pot-node.example/v1?network=sepolia",
  ]) {
    assert.deepEqual(
      checkDeployEnv({ ...POT, VITE_CREATON_RPC_URL: address }).problems,
      [],
      address,
    );
  }
});

test("a node address the page's own reader would drop is refused, not reported as the pot's node", () => {
  for (const address of [
    "HTTPS://pot-node.example",
    "https:/pot-node.example",
    "https:pot-node.example",
  ]) {
    // The app's own node is named too: without the refusal the page would quietly read the pot from that one.
    const { problems, summary } = checkDeployEnv({
      ...SEPOLIA,
      ...POT,
      VITE_CREATON_RPC_URL: address,
    });
    assert.deepEqual(
      problems,
      [
        "VITE_CREATON_RPC_URL must start with https:// in lower case: the page would not use it as written.",
      ],
      address,
    );
    assert.ok(!summary.some((line) => line.includes("node pot-node.example")));
  }
});

test("the build check script reads the pot's settings from the environment it is given", async () => {
  const { spawnSync } = await import("node:child_process");
  const run = (env) =>
    spawnSync(
      process.execPath,
      [
        "--experimental-strip-types",
        fileURLToPath(
          new URL("../../../../scripts/check-deploy-env.mjs", import.meta.url),
        ),
      ],
      { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" },
    );
  const ok = run(POT);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Pot \(backing with play money\): on/);
  const bad = run({ ...POT, VITE_CREATON_CHAIN_ID: "" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /VITE_CREATON_LAUNCHER is set without/);
});
