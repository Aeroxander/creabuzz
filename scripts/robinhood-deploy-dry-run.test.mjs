// The Robinhood testnet deploy path: the document gives the exact command the flags module holds, the dry run's pieces are what the
// document lists, and (when asked for, because it takes minutes) the whole rehearsal on a local anvil holds. Run: `just robinhood-test`.
// The rehearsal needs Foundry, `forge build` in contracts/seal and `pnpm install`; set ROBINHOOD_DRY_RUN=1 to include it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  COMMON_FLAGS,
  DEPLOY_TARGET,
  forgeDeployArgs,
} from "./robinhood-deploy-flags.mjs";
import { CODE_SIZE_LIMIT } from "./seal-deploy-size.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const doc = readFileSync(
  join(root, "docs/next-version/DEPLOY-TEST-NETWORK.md"),
  "utf8",
);
const section = doc.slice(doc.indexOf("## Robinhood testnet, step by step"));

test("the document gives the real deploy's command word for word, the one the dry run rehearses", () => {
  const real = forgeDeployArgs({
    rpcUrl: "$RPC_URL",
    sender: "$DEPLOYER",
    signer: ["--account", "$KEYSTORE"],
  });
  assert.ok(
    section.includes(`forge ${real.join(" ")}`),
    `the document does not hold: forge ${real.join(" ")}`,
  );
  // what the flags mean for a chain whose limit is larger than a stock one
  assert.ok(
    COMMON_FLAGS.includes("--code-size-limit") &&
      COMMON_FLAGS.includes(String(CODE_SIZE_LIMIT)),
  );
  assert.ok(
    COMMON_FLAGS.includes("--broadcast") && COMMON_FLAGS.includes("--slow"),
  );
  assert.equal(DEPLOY_TARGET, "script/DeployRobinhood.s.sol:DeployRobinhood");
});

test("the dry run differs from the real deploy in who signs and nothing else", () => {
  const real = forgeDeployArgs({
    rpcUrl: "R",
    sender: "S",
    signer: ["--account", "K"],
  });
  const dry = forgeDeployArgs({
    rpcUrl: "R",
    sender: "S",
    signer: ["--unlocked"],
  });
  assert.deepEqual(
    real.filter((arg) => !["--account", "K"].includes(arg)),
    dry.filter((arg) => arg !== "--unlocked"),
  );
  // no key ever appears in the command: a keystore's name, a ledger, or anvil's unlocked account
  assert.ok(!real.some((arg) => /^0x[0-9a-fA-F]{64}$/.test(arg)));
  assert.ok(!real.includes("--private-key"));
});

test("the document says what the steps need and what is still open, and holds no key", () => {
  for (const needle of [
    "robinhood-readiness",
    "DeployRobinhood",
    "robinhood-deployment.mjs",
    "build:robinhood-testnet",
    "robinhood-deploy-dry-run",
    "frozen",
    "Launcher",
  ])
    assert.ok(
      section.includes(needle),
      `the Robinhood section does not mention ${needle}`,
    );
  assert.doesNotMatch(
    section,
    /0x[0-9a-fA-F]{64}\b/,
    "a 32-byte hex value (a key?) is written in the section",
  );
  assert.doesNotMatch(section, /--private-key/);
});

const rehearsal =
  process.env.ROBINHOOD_DRY_RUN === "1"
    ? false
    : "set ROBINHOOD_DRY_RUN=1 (takes minutes; needs Foundry)";
test("the rehearsal on a local anvil holds", {
  skip: rehearsal,
  timeout: 900_000,
}, () => {
  const run = spawnSync(
    process.execPath,
    [join(root, "scripts/robinhood-deploy-dry-run.mjs")],
    { encoding: "utf8", cwd: root },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /Dry run held: 5 steps/);
});
