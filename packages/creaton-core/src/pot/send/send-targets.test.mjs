// The contracts a passkey send may go to: those read from a project's record, plus the build's own, which each client
// passes in. Run with: node --experimental-strip-types --test src/pot/send/send-targets.test.mjs
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

import {
  forgetSendTargets,
  knownSendTargets,
  rememberSendTargets,
} from "./send-targets.ts";

const TREASURY = `0x${"Ab".repeat(20)}`;
const SHARES = `0x${"cd".repeat(20)}`;
const LAUNCHER = `0x${"EF".repeat(20)}`;
const DOLLAR = `0x${"12".repeat(20)}`;

beforeEach(forgetSendTargets);

test("the list is the record's contracts plus the build's, lower-case", () => {
  rememberSendTargets([TREASURY, SHARES]);
  assert.deepEqual(
    [...knownSendTargets([LAUNCHER, DOLLAR])].sort(),
    [TREASURY, SHARES, LAUNCHER, DOLLAR].map((a) => a.toLowerCase()).sort(),
  );
});

test("what is not an address is never on it, from the record or the build", () => {
  rememberSendTargets([null, undefined, "", "0x12", `${TREASURY}00`]);
  assert.deepEqual(
    [...knownSendTargets([undefined, 7, "not an address", LAUNCHER])],
    [LAUNCHER.toLowerCase()],
  );
});

test("the build's addresses are not remembered: another build's list does not carry them", () => {
  knownSendTargets([LAUNCHER]);
  assert.deepEqual([...knownSendTargets()], []);
});

test("forgetting clears what was remembered", () => {
  rememberSendTargets([TREASURY]);
  forgetSendTargets();
  assert.deepEqual([...knownSendTargets([])], []);
});
