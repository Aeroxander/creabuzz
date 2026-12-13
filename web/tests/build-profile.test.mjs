// `pnpm -C web build:robinhood-testnet`, run as a person would run it but with `--check` (nothing is built): the profile's script
// reads an env file and the deploy's file, refuses what does not fit, and says what the page would offer. Also pins the picker's
// entry for the chain to the profile (the node and explorer must not drift apart).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { NETWORK_PROFILES } from "@creaton/core/pot/network-profile.ts";

import {
  VITE_ENV_FILES,
  buildEnv,
  envFilesInTheWay,
} from "../scripts/build-profile-env.mjs";
import { CHAIN_PRESETS } from "../src/features/launchpad/chain-config.ts";

const script = join(
  dirname(fileURLToPath(import.meta.url)),
  "../scripts/build-profile.mjs",
);
const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const DEPLOYED = {
  chainId: 46630,
  quote: addr(0xd011a2),
  launcher: addr(0xa001),
  access: addr(0xa002),
  sales: addr(0xa003),
  block: 164_000_100,
  salesBlock: 164_000_120,
  blocksFrom: "receipts",
};
const SERVER = `${"ab".repeat(32)}@https://key-1.example.org`;

/**
 * Runs the script (with `--check` unless `build` is set) against a folder holding the given env file text and deployments object.
 * The folder is also the "web folder" of the run (`--web`), so a developer's own web/.env.local never decides a test; `webFiles`
 * puts env files for Vite (name: text) into it, and `fakePnpm` puts a `pnpm` that records its environment first on PATH.
 */
function check({
  env = `VITE_CREATON_KEY_SERVERS=${SERVER}\n`,
  deployed = DEPLOYED,
  args = [],
  shell = {},
  webFiles = {},
  build = false,
  fakePnpm = false,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "profile-"));
  try {
    const web = join(dir, "web");
    mkdirSync(web);
    for (const [name, text] of Object.entries(webFiles))
      writeFileSync(join(web, name), text);
    const settingsFile = join(dir, "profile.env.local");
    const deployments = join(dir, "deployed.json");
    const seen = join(dir, "pnpm-saw.json");
    if (fakePnpm) {
      const bin = join(dir, "bin");
      mkdirSync(bin);
      writeFileSync(
        join(bin, "pnpm"),
        `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), env: process.env }));\n`,
      );
      chmodSync(join(bin, "pnpm"), 0o755);
    }
    if (env !== null) writeFileSync(settingsFile, env);
    if (deployed !== null) writeFileSync(deployments, JSON.stringify(deployed));
    const run = spawnSync(
      process.execPath,
      [
        "--experimental-strip-types",
        "--no-warnings",
        script,
        "robinhood-testnet",
        ...(build ? [] : ["--check"]),
        "--web",
        web,
        "--settings",
        settingsFile,
        "--deployments",
        deployments,
        ...args,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          ...(fakePnpm
            ? { PATH: `${join(dir, "bin")}:${process.env.PATH}` }
            : {}),
          ...shell,
        },
      },
    );
    return {
      status: run.status,
      out: `${run.stdout}${run.stderr}`,
      saw: existsSync(seen) ? JSON.parse(readFileSync(seen, "utf8")) : null,
      web,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a good deploy and key servers: the build is checked and says what the page will offer", () => {
  const run = check();
  assert.equal(run.status, 0, run.out);
  assert.match(run.out, /Robinhood testnet: this build of the web app:/);
  assert.match(
    run.out,
    /Pot \(backing with play money\): on \(Robinhood testnet \(46630\)/,
  );
  assert.match(
    run.out,
    new RegExp(`VITE_CREATON_ACCESS_SALES=${DEPLOYED.sales}`),
  );
  assert.match(run.out, /VITE_CREATON_ACCESS_SALES_FROM_BLOCK=164000120/);
  assert.match(run.out, /Checked only: nothing was built\./);
});

test("the settings the check prints are the profile's, whatever the shell has set", () => {
  const run = check({
    shell: { VITE_CREATON_CHAIN_ID: "1", VITE_CREATON_LAUNCHER: addr(9) },
  });
  assert.equal(run.status, 0, run.out);
  assert.match(run.out, /VITE_CREATON_CHAIN_ID=46630/);
});

test("the environment of the build is the shell's without its VITE_ and CREATON_ names, and the profile's settings win", () => {
  const env = buildEnv(
    {
      PATH: "/usr/bin",
      HOME: "/home/x",
      VITE_CREATON_CHAIN_ID: "1",
      VITE_ENABLE_MAINNET: "true",
      CREATON_IMAGE_TARGET: "elsewhere",
      CREATON_ONLY_IN_THE_SHELL: "x",
    },
    { VITE_CREATON_CHAIN_ID: "46630", VITE_CREATON_KEY_SERVERS: SERVER },
  );
  assert.deepEqual(env, {
    PATH: "/usr/bin",
    HOME: "/home/x",
    VITE_CREATON_CHAIN_ID: "46630",
    VITE_CREATON_KEY_SERVERS: SERVER,
  });
});

test("the build itself (pnpm build) is started in the web folder with the profile's settings and none of the shell's VITE_ or CREATON_ names", () => {
  const run = check({
    build: true,
    fakePnpm: true,
    shell: {
      VITE_CREATON_CHAIN_ID: "1",
      VITE_ENABLE_MAINNET: "true",
      CREATON_IMAGE_TARGET: "elsewhere",
    },
  });
  assert.equal(run.status, 0, run.out);
  assert.ok(run.saw, "pnpm was started");
  assert.deepEqual(run.saw.args, ["build"]);
  assert.equal(run.saw.cwd, run.web);
  assert.equal(run.saw.env.VITE_CREATON_CHAIN_ID, "46630");
  assert.equal(run.saw.env.VITE_ENABLE_MAINNET, undefined);
  assert.equal(run.saw.env.CREATON_IMAGE_TARGET, undefined);
  assert.ok(run.saw.env.PATH, "what the build tools need is kept");
});

test("an env file Vite would read into the build (a developer's .env.local) refuses the build, and nothing is built", () => {
  assert.deepEqual(VITE_ENV_FILES, [
    ".env",
    ".env.local",
    ".env.production",
    ".env.production.local",
  ]);
  for (const name of VITE_ENV_FILES) {
    for (const build of [false, true]) {
      const run = check({
        build,
        fakePnpm: true,
        webFiles: { [name]: "VITE_ENABLE_MAINNET=true\n" },
      });
      assert.equal(run.status, 1, `${name} (build ${build}): ${run.out}`);
      assert.match(run.out, new RegExp(`${name.replace(".", "\\.")} is there`));
      assert.match(run.out, /Move it aside/);
      assert.equal(run.saw, null, `${name}: pnpm was not started`);
      assert.doesNotMatch(run.out, /Checked only/);
    }
  }
  const empty = mkdtempSync(join(tmpdir(), "profile-empty-"));
  try {
    assert.deepEqual(envFilesInTheWay(empty), [], "an empty folder: none");
    writeFileSync(join(empty, ".env.local"), "x=1\n");
    assert.deepEqual(envFilesInTheWay(empty), [".env.local"]);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
  // files Vite does not read into a production build are not in the way
  const other = check({
    webFiles: { ".env.development": "x=1\n", ".env.example": "x=1\n" },
  });
  assert.equal(other.status, 0, other.out);
});

test("what does not fit is refused with the reason, and nothing is built", () => {
  const cases = [
    [
      "a deploy for another chain",
      { deployed: { ...DEPLOYED, chainId: 11155111 } },
      /not Robinhood testnet \(46630\)/,
    ],
    [
      "block numbers the script wrote itself",
      { deployed: { ...DEPLOYED, blocksFrom: "script" } },
      /block numbers are the script's own/,
    ],
    [
      "no key servers",
      { env: "# nothing\n" },
      /VITE_CREATON_KEY_SERVERS is missing/,
    ],
    [
      "a node address that carries a key",
      {
        env: `VITE_CREATON_KEY_SERVERS=${SERVER}\nVITE_CREATON_RPC_URL=https://node.example/v1?apikey=abc\n`,
      },
      /carries a key in its address/,
    ],
    [
      "an env file line that is not NAME=value",
      { env: `VITE_CREATON_KEY_SERVERS=${SERVER}\nnonsense\n` },
      /line 2 is not NAME=value/,
    ],
    ["no env file", { env: null }, /is missing: copy/],
    ["no deployments file", { deployed: null }, /deploy first/],
  ];
  for (const [what, input, pattern] of cases) {
    const run = check(input);
    assert.equal(run.status, 1, `${what}: ${run.out}`);
    assert.match(run.out, pattern, what);
    assert.doesNotMatch(run.out, /Checked only/, what);
  }
});

test("an unknown profile is a usage error", () => {
  const run = spawnSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--no-warnings",
      script,
      "robinhood-mainnet",
    ],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 2);
  assert.match(run.stderr, /usage: build-profile\.mjs <robinhood-testnet>/);
});

test("the network picker's entry for the chain is the profile's: same node, same explorer, same id", () => {
  const profile = NETWORK_PROFILES["robinhood-testnet"];
  const preset = CHAIN_PRESETS.find((p) => p.chainId === profile.chainId);
  assert.ok(preset, "the picker lists the profile's chain");
  assert.equal(preset.rpcUrl, profile.rpcUrl);
  assert.equal(preset.explorer, profile.explorer);
  assert.equal(preset.id, "robinhood-testnet");
});
