// Whether a build may take part in a project's money: its network, and the contracts a record names. Run with:
// node --experimental-strip-types --test src/pot/build-fit.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { buildFits, recordFitsBuild } from "./build-fit.ts";
import { parsePotNetwork } from "./network.ts";

const LAUNCHER = "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0";
const DOLLAR = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const OTHER = `0x${"7".repeat(40)}`;

// The build's network the way a build makes it: from its settings, through the one parser.
const WITH_DOLLAR = parsePotNetwork({
  VITE_CREATON_CHAIN_ID: "31337",
  VITE_CREATON_LAUNCHER: LAUNCHER,
  VITE_CREATON_DOLLAR: DOLLAR,
});
const NO_DOLLAR = parsePotNetwork({
  VITE_CREATON_CHAIN_ID: "31337",
  VITE_CREATON_LAUNCHER: LAUNCHER,
});
const NO_NETWORK = parsePotNetwork({});

const record = (launcher, dollar) => ({ launcher, contracts: { dollar } });

test("the settings used here parse the way the test assumes", () => {
  assert.equal(WITH_DOLLAR.dollar, DOLLAR.toLowerCase());
  assert.equal(NO_DOLLAR.dollar, null);
  assert.equal(NO_NETWORK, null);
});

test("a build that names no network is refused every money step", () => {
  assert.equal(buildFits(NO_NETWORK, 31337), "no-network");
});

test("a build for another network than the project's is refused, and says which case it is", () => {
  assert.equal(buildFits(WITH_DOLLAR, 11155111), "other");
  assert.equal(buildFits(WITH_DOLLAR, 31337), "yes");
});

test("a record that names the build's own Launcher and dollar fits, however the addresses are cased", () => {
  assert.equal(recordFitsBuild(WITH_DOLLAR, record(LAUNCHER, DOLLAR)), true);
  assert.equal(
    recordFitsBuild(
      WITH_DOLLAR,
      record(LAUNCHER.toLowerCase(), DOLLAR.toUpperCase().replace("0X", "0x")),
    ),
    true,
  );
});

test("a record that names another Launcher is refused", () => {
  assert.equal(recordFitsBuild(WITH_DOLLAR, record(OTHER, DOLLAR)), false);
  assert.equal(recordFitsBuild(NO_DOLLAR, record(OTHER, DOLLAR)), false);
});

test("a record that names another dollar is refused only when the build names one", () => {
  assert.equal(recordFitsBuild(WITH_DOLLAR, record(LAUNCHER, OTHER)), false);
  assert.equal(recordFitsBuild(NO_DOLLAR, record(LAUNCHER, OTHER)), true);
});

test("with no network there is nothing to compare a record with: the network check is what refuses that build", () => {
  assert.equal(recordFitsBuild(NO_NETWORK, record(OTHER, OTHER)), true);
  assert.equal(buildFits(NO_NETWORK, 31337), "no-network");
});
