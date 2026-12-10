// Who sends what for a project: the runner alone, a Pair's signer through the Pair, anyone else not at all. Ported from the
// phone app's runner test. Run with: node --experimental-strip-types --test src/pot/runner/runner.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { decodeCall } from "../abi-codec.ts";
import { PAIR_ABI, TREASURY_ABI } from "../abis.generated.ts";
import { drawCall } from "../pot-calls.ts";
import {
  asRunner,
  checkInFor,
  mayCheckIn,
  NO_RECORD,
  runnerRole,
  runnerSend,
} from "./runner.ts";
import { doneWords } from "./runner-words.ts";

const FOUNDER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const BACKER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const STRANGER = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";
const TREASURY = "0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9";
const PAIR = `0x${"9".repeat(40)}`;
const HASH = `0x${"ab".repeat(32)}`;

/** A call's function name and arguments. */
function decoded(abi, data) {
  const call = decodeCall(abi, data);
  return { name: call?.name, args: call?.args };
}

/** Only what the runner rules read of a record: who runs it, whether it wound down, and the Treasury. */
const alone = () => ({
  windDown: null,
  runner: { address: FOUNDER, isPair: false, signers: null },
  contracts: { treasury: TREASURY },
});
/** The same project, run by a Pair of two signers instead of one person. */
const pairRun = () => ({
  ...alone(),
  runner: { address: PAIR, isPair: true, signers: [FOUNDER, BACKER] },
});

test("the runner acts alone, a Pair's signer through the Pair, anyone else not at all", () => {
  assert.deepEqual(runnerRole(alone(), FOUNDER), { kind: "alone" });
  // An address in another case is the same account.
  assert.deepEqual(
    runnerRole(alone(), FOUNDER.toUpperCase().replace("0X", "0x")),
    {
      kind: "alone",
    },
  );
  assert.deepEqual(runnerRole(alone(), BACKER), { kind: "none" });
  assert.deepEqual(runnerRole(alone(), null), { kind: "none" });
  assert.deepEqual(runnerRole(pairRun(), BACKER), {
    kind: "signer",
    pair: PAIR,
  });
  assert.deepEqual(runnerRole(pairRun(), STRANGER), { kind: "none" });
  // The Pair's own address is not a person who can send, but it is the runner.
  assert.deepEqual(runnerRole(pairRun(), PAIR), { kind: "alone" });
  // A record that lists signers but says it is not a Pair gives them nothing.
  assert.deepEqual(
    runnerRole(
      { ...alone(), runner: { ...pairRun().runner, isPair: false } },
      BACKER,
    ),
    { kind: "none" },
  );
});

test("nobody checks in on a wound-down project", () => {
  const wound = { ...alone(), windDown: { kind: 1, at: 1 } };
  assert.deepEqual(runnerRole(wound, FOUNDER), { kind: "none" });
  assert.equal(mayCheckIn(wound, FOUNDER), false);
  assert.equal(checkInFor(wound, FOUNDER, HASH), null);
  assert.equal(
    asRunner(
      wound,
      FOUNDER,
      drawCall({ treasury: TREASURY, to: STRANGER, amount: 1n }),
    ),
    null,
  );
});

test("a check-in goes to the Treasury for the runner and to the Pair for its signer, with the record's hash", () => {
  const own = checkInFor(alone(), FOUNDER, HASH);
  assert.equal(own?.to, TREASURY);
  assert.deepEqual(decoded(TREASURY_ABI, own?.data ?? ""), {
    name: "checkIn",
    args: [HASH],
  });
  const viaPair = checkInFor(pairRun(), BACKER, HASH);
  assert.equal(viaPair?.to, PAIR);
  assert.deepEqual(decoded(PAIR_ABI, viaPair?.data ?? ""), {
    name: "checkIn",
    args: [HASH],
  });
  assert.equal(checkInFor(alone(), BACKER, HASH), null);
  assert.equal(mayCheckIn(alone(), FOUNDER), true);
  assert.equal(mayCheckIn(alone(), BACKER), false);
  // With no weekly update to point at, the check-in carries 32 zero bytes.
  assert.equal(NO_RECORD, `0x${"0".repeat(64)}`);
  assert.deepEqual(
    decoded(TREASURY_ABI, checkInFor(alone(), FOUNDER, NO_RECORD)?.data ?? ""),
    {
      name: "checkIn",
      args: [NO_RECORD],
    },
  );
});

test("a runner-only call is sent straight by the runner, proposed by a Pair's signer, and refused to anyone else", () => {
  const inner = drawCall({
    treasury: TREASURY,
    to: STRANGER,
    amount: 1_000_000n,
  });
  assert.deepEqual(asRunner(alone(), FOUNDER, inner), {
    call: inner,
    through: "alone",
  });
  const proposed = asRunner(pairRun(), FOUNDER, inner);
  assert.equal(proposed?.through, "pair");
  assert.equal(proposed?.call.to, PAIR);
  assert.deepEqual(decoded(PAIR_ABI, proposed?.call.data ?? ""), {
    name: "propose",
    args: [TREASURY, inner.data],
  });
  assert.equal(asRunner(alone(), STRANGER, inner), null);
  assert.equal(asRunner(pairRun(), STRANGER, inner), null);
});

test("a money sheet sends one call, and says who has to say yes when it landed", () => {
  const inner = drawCall({
    treasury: TREASURY,
    to: STRANGER,
    amount: 1_000_000n,
  });
  assert.deepEqual(runnerSend(alone(), FOUNDER, inner), {
    calls: [inner],
    through: "alone",
  });
  const viaPair = runnerSend(pairRun(), BACKER, inner);
  assert.equal(viaPair?.calls.length, 1);
  assert.equal(viaPair?.calls[0].to, PAIR);
  assert.equal(viaPair?.through, "pair");
  assert.equal(runnerSend(alone(), STRANGER, inner), null);
  assert.equal(doneWords("alone", "Drawn."), "Drawn.");
  assert.equal(
    doneWords("pair", "Drawn."),
    "Asked. It happens when the other signer confirms.",
  );
});
