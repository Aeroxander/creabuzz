// Builds the web app for a named network profile (packages/creaton-core/src/pot/network-profile.ts), after checking that what the
// build would offer is what was deployed. Today the one profile is `robinhood-testnet`.
//
//   pnpm -C web build:robinhood-testnet                       # check, then build into web/dist
//   pnpm -C web build:robinhood-testnet -- --check            # only check: print what the build would offer, build nothing
//   ... -- --settings <path> --deployments <path>             # other paths than the defaults below
//
// (The flag is not `--env-file`: node itself takes that one, wherever it stands on the command line.)
// Settings: web/profiles/<profile>.env.local (copy of the .env.example beside it), and the deploy's file
// contracts/seal/deployments/seal-robinhood-46630.json. Only the settings the profile makes reach the build: the shell's own
// VITE_* and CREATON_* names are not passed on (build-profile-env.mjs, buildEnv), and the build is refused while the web folder
// holds an env file Vite would read (.env, .env.local, .env.production, .env.production.local): move it aside for this build.
// Without that a developer's own file would reach the page past every check below. No key is read or needed.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  NETWORK_PROFILES,
  parseEnvFile,
  profileBuild,
} from "@creaton/core/pot/network-profile.ts";

import { checkDeployEnv } from "../src/features/launchpad/lib/deploy-env.ts";
import { buildEnv, envFilesInTheWay } from "./build-profile-env.mjs";

let web = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2).filter((arg) => arg !== "--");
const profileId = args.shift();
const options = {
  check: false,
  settingsFile: undefined,
  deployments: undefined,
};
while (args.length > 0) {
  const arg = args.shift();
  if (arg === "--check") options.check = true;
  else if (arg === "--web") {
    // the web folder: where `pnpm build` runs and Vite looks for env files (the default is this one; a test points it elsewhere)
    const value = args.shift();
    if (value === undefined) usage();
    web = resolve(value);
  } else if (arg === "--settings" || arg === "--deployments") {
    const value = args.shift();
    if (value === undefined) usage();
    options[arg === "--settings" ? "settingsFile" : "deployments"] =
      resolve(value);
  } else usage();
}
if (!profileId || !NETWORK_PROFILES[profileId]) usage();

function usage() {
  console.error(
    `usage: build-profile.mjs <${Object.keys(NETWORK_PROFILES).join("|")}> [--check] [--settings <path>] [--deployments <path>] [--web <folder>]`,
  );
  process.exit(2);
}
const stop = (lines) => {
  console.error(`${profileId}: the build cannot go ahead:`);
  for (const line of lines) console.error(`  - ${line}`);
  process.exit(1);
};

const inTheWay = envFilesInTheWay(web);
if (inTheWay.length > 0)
  stop(
    inTheWay.map(
      (name) =>
        `${join(web, name)} is there: Vite would read it into this build, past the checks on the profile's settings. Move it aside for this build.`,
    ),
  );

const settingsFile =
  options.settingsFile ?? join(web, `profiles/${profileId}.env.local`);
if (!existsSync(settingsFile))
  stop([
    `${settingsFile} is missing: copy ${join(web, `profiles/${profileId}.env.example`)} to it and fill it in.`,
  ]);
const { env: hand, bad } = parseEnvFile(readFileSync(settingsFile, "utf8"));
if (bad.length > 0) stop(bad.map((line) => `${settingsFile}: ${line}`));
const deploymentsFile =
  options.deployments ??
  resolve(
    web,
    hand.ROBINHOOD_DEPLOYMENTS_FILE ??
      "../contracts/seal/deployments/seal-robinhood-46630.json",
  );
if (!existsSync(deploymentsFile))
  stop([
    `${deploymentsFile} is missing: deploy first (docs/next-version/DEPLOY-TEST-NETWORK.md, "Robinhood testnet, step by step").`,
  ]);

const built = profileBuild(
  profileId,
  readFileSync(deploymentsFile, "utf8"),
  hand,
);
if (built.problems.length > 0) stop(built.problems);
// The same check a hosted build runs (the settings must fit together, no node address may carry a key).
const checked = checkDeployEnv(built.env);
if (checked.problems.length > 0) stop(checked.problems);

console.log(`${NETWORK_PROFILES[profileId].name}: this build of the web app:`);
for (const line of checked.summary) console.log(`  ${line}`);
for (const [name, value] of Object.entries(built.env))
  console.log(`  ${name}=${value}`);
if (options.check) {
  console.log("Checked only: nothing was built.");
  process.exit(0);
}
// Only the profile's settings and what the build tools need (see buildEnv).
const result = spawnSync("pnpm", ["build"], {
  cwd: web,
  stdio: "inherit",
  env: buildEnv(process.env, built.env),
});
process.exit(result.status ?? 1);
