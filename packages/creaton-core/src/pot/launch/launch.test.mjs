// The launch sheet's numbers and words, the Shares' name and ticker, the launch call and the "already open" read. Run with:
// node --experimental-strip-types --test src/pot/launch/launch.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import { chainKeyOf, projectIdOf } from "../../launchpad/project-chain.ts";
import { decodeCall } from "../abi-codec.ts";
import { LAUNCHER_ABI } from "../abis.generated.ts";
import { fakeChain } from "../fake-chain.mjs";
import { launchIdentity, sharesName, sharesSymbol } from "./launch-ids.ts";
import { launchCallFor } from "./launch-plan.ts";
import { isLaunched } from "./launch-read.ts";
import {
  afterLaunch,
  allowanceForBackers,
  DEFAULT_LAUNCH_DRAFT,
  fixedLimits,
  launchTermsSentence,
  poolForBackers,
  readLaunchTerms,
  SETTINGS_MOVED_WORDS,
} from "./launch-terms.ts";
import { parseRate } from "./rate-text.ts";

const SHARE = 10n ** 18n;
const LAUNCHER = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const FOUNDER = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const TREASURY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const ZERO = "0x0000000000000000000000000000000000000000";
const KEY = `0x${"11".repeat(32)}`;
const COORDINATE = `37001:${"b".repeat(64)}:demo`;

const OFFER = {
  settingsHash: `0x${"22".repeat(32)}`,
  dollar: "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512",
  feeBps: 200,
  unit: 7 * 24 * 3600,
  agentUsd: 50_000_000n,
  maxRatePpm: 2_000,
  holderPause: null,
  maxTeamPool: 100_000_000n * SHARE,
  agentShareDiv: 10_000n,
  rules: {
    minJoin: 1_000_000n,
    checkInUnits: 4,
    windDownUnits: 12,
    cliffUnits: 4,
    vestUnits: 52,
  },
};

test("the sheet starts at 0.10% a day and 10,000,000 Team Shares", () => {
  assert.deepEqual(DEFAULT_LAUNCH_DRAFT, { rate: "0.10", pool: "10,000,000" });
  assert.deepEqual(readLaunchTerms(DEFAULT_LAUNCH_DRAFT, OFFER), {
    ok: true,
    ratePpm: 1_000,
    teamPool: 10_000_000n * SHARE,
  });
});

test("a typed rate reads in parts per million; 0.2 is 2,000", () => {
  assert.equal(parseRate("0.2"), 2_000);
  assert.equal(parseRate("0.10"), 1_000);
  assert.equal(parseRate("0.2%"), 2_000);
  assert.equal(parseRate("0"), 0);
  for (const text of ["", "abc", "-1", "0.00001", "1,5"])
    assert.equal(parseRate(text), null, text);
  const terms = readLaunchTerms({ rate: "0.2", pool: "0" }, OFFER);
  assert.deepEqual(terms, { ok: true, ratePpm: 2_000, teamPool: 0n });
});

test("zero switches the allowance off and leaves no Team pool, and each says so", () => {
  assert.deepEqual(readLaunchTerms({ rate: "0", pool: "0" }, OFFER), {
    ok: true,
    ratePpm: 0,
    teamPool: 0n,
  });
  assert.match(allowanceForBackers(0), /switched off/);
  assert.match(poolForBackers(0n), /no Team Shares/);
  assert.match(allowanceForBackers(1_000), /0\.10% .*1 dollar of every 1,000/);
  assert.match(
    poolForBackers(10_000_000n * SHARE),
    /^For backers: 10,000,000 Team Shares/,
  );
});

test("numbers above the Launcher's ceilings are refused, box by box", () => {
  const got = readLaunchTerms({ rate: "0.21", pool: "100,000,001" }, OFFER);
  assert.equal(got.ok, false);
  assert.equal(got.rate, "The most it can be is 0.20% a day.");
  assert.equal(got.pool, "The most is 100,000,000 Team Shares.");
  // At the ceiling itself is allowed.
  assert.equal(
    readLaunchTerms({ rate: "0.20", pool: "100,000,000" }, OFFER).ok,
    true,
  );
  const empty = readLaunchTerms({ rate: " ", pool: "" }, OFFER);
  assert.match(empty.rate, /Write 0 to switch the allowance off/);
  assert.match(empty.pool, /Write 0 for none/);
  const wrong = readLaunchTerms({ rate: "lots", pool: "1.5" }, OFFER);
  assert.equal(wrong.rate, "Write a percent a day, like 0.10.");
  assert.equal(
    wrong.pool,
    "Write a whole number of Team Shares, like 10,000,000.",
  );
});

test("the limits are said from the offer, in plain dollars", () => {
  const lines = fixedLimits(OFFER);
  assert.equal(
    lines[0],
    "Creaton takes 2% of the money people put in, and nothing when they take it out.",
  );
  assert.equal(lines[1], "The smallest backing is 1 dollar.");
  assert.match(
    lines[6],
    /at most 50 dollars a day, and use at most one part in 10,000/,
  );
  // A backing floor below a cent still reads as what it is, never "0.00".
  const small = fixedLimits({
    ...OFFER,
    rules: { ...OFFER.rules, minJoin: 5_000n },
  });
  assert.equal(small[1], "The smallest backing is 0.005 dollars.");
  assert.match(afterLaunch(OFFER).can, /that waits about 7 days/);
  assert.match(
    launchTermsSentence("Demo", { ok: true, ratePpm: 1_000, teamPool: 0n }),
    /^Demo will be put on the network with a daily allowance of 0\.10%/,
  );
  assert.match(SETTINGS_MOVED_WORDS, /Nothing was sent/);
});

test("the Shares' ticker is the name's Latin letters, or SHARES", () => {
  assert.equal(sharesSymbol("Demo project 2"), "DEMOPROJECT");
  assert.equal(sharesSymbol("Café"), "CAFE");
  assert.equal(sharesSymbol("Проект"), "SHARES");
  assert.equal(sharesSymbol("音楽"), "SHARES");
});

test("the Shares' name is cut at 64 bytes without splitting a letter", () => {
  assert.equal(sharesName("  Demo   project "), "Demo project");
  assert.equal(sharesName("   "), "Shares");
  assert.equal(sharesName("a".repeat(70)), "a".repeat(64));
  // "é" is two bytes: 32 of them fill 64 bytes exactly; one more would split nothing, it is left out.
  const cut = sharesName("é".repeat(40));
  assert.equal(cut, "é".repeat(32));
  // A three-byte letter that would end past 64 is left out whole.
  const odd = sharesName(`${"a".repeat(63)}音`);
  assert.equal(odd, "a".repeat(63));
  assert.ok(new TextEncoder().encode(odd).length <= 64);
});

test("the launch call carries the record's id, the name, the ticker and the two numbers", () => {
  const project = { coordinate: COORDINATE, name: "Demo project" };
  const identity = launchIdentity(project, FOUNDER);
  assert.equal(identity.projectId, projectIdOf(COORDINATE));
  assert.equal(identity.key, chainKeyOf(FOUNDER, identity.projectId));
  const call = launchCallFor({
    launcher: LAUNCHER,
    project,
    founder: FOUNDER,
    terms: { ok: true, ratePpm: 1_000, teamPool: 10_000_000n * SHARE },
    offer: OFFER,
  });
  const found = decodeCall(LAUNCHER_ABI, call.data);
  assert.equal(found.name, "launch");
  assert.deepEqual(found.args, [
    identity.projectId,
    "Demo project",
    "DEMOPROJECT",
    [1_000n, 10_000_000n * SHARE],
    OFFER.settingsHash,
  ]);
  assert.equal(call.to.toLowerCase(), LAUNCHER);
});

const selector = (signature) =>
  `0x${bytesToHex(keccak_256(new TextEncoder().encode(signature))).slice(0, 8)}`;

test("already open: true when the Launcher knows the key", async () => {
  const { read } = fakeChain({
    projectByKey: [
      [FOUNDER, TREASURY, TREASURY, TREASURY, TREASURY, 1_700_000_000n],
    ],
  });
  assert.equal(await isLaunched(read, LAUNCHER, KEY), true);
});

test("already open: false on the Launcher's UnknownProject refusal, by data or by name", async () => {
  const data = selector("UnknownProject()");
  const byData = fakeChain({
    projectByKey: () => {
      throw Object.assign(new Error("execution reverted"), { data });
    },
  });
  assert.equal(await isLaunched(byData.read, LAUNCHER, KEY), false);
  const byName = fakeChain({
    projectByKey: () => {
      throw new Error("execution reverted: UnknownProject()");
    },
  });
  assert.equal(await isLaunched(byName.read, LAUNCHER, KEY), false);
});

test("already open: false when the Launcher answers with an empty project", async () => {
  const { read } = fakeChain({
    projectByKey: [[ZERO, ZERO, ZERO, ZERO, ZERO, 0n]],
  });
  assert.equal(await isLaunched(read, LAUNCHER, KEY), false);
});

test("already open: any other failure is thrown, never read as 'no'", async () => {
  const down = async () => {
    throw new Error("fetch failed");
  };
  await assert.rejects(() => isLaunched(down, LAUNCHER, KEY), /fetch failed/);
  const other = fakeChain({
    projectByKey: () => {
      throw new Error("execution reverted: DoorShut()");
    },
  });
  await assert.rejects(() => isLaunched(other.read, LAUNCHER, KEY), /DoorShut/);
  const garbled = async () => "0x";
  await assert.rejects(() => isLaunched(garbled, LAUNCHER, KEY));
});
