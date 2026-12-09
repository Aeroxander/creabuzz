// What a Back box says about the account's play dollars, from a real read against a stand-in node. Run with:
// node --experimental-strip-types --test src/features/pot/lib/play-dollars.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { decodeCall } from "@creaton/core/pot/abi-codec.ts";
import { PLAY_DOLLAR_ABI } from "@creaton/core/pot/abis.generated.ts";
import { fakeChain } from "@creaton/core/pot/fake-chain.mjs";

import {
  getLabel,
  giveWords,
  heldWords,
  PLAY_DOLLARS_DONE,
  PLAY_DOLLARS_LOOK,
  PLAY_DOLLARS_READ_FAILED,
  playDollarsAction,
  playDollarsView,
  readPlayDollars,
  TAKEN,
  takeLabel,
} from "./play-dollars.ts";

const DOLLAR = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const ME = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const OTHER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

/** A dollar whose faucet gives 1,000 and that `takers` already used. */
function dollar({ takers = [], held = 5_000_000n } = {}) {
  return fakeChain({
    faucetUsed: (account) => [takers.includes(account.toLowerCase())],
    FAUCET_AMOUNT: [1_000_000_000n],
    balanceOf: () => [held],
  });
}

async function viewFor(account, options, playMoney = true) {
  const { read } = dollar(options);
  return playDollarsView({
    playMoney,
    dollar: DOLLAR,
    read: await readPlayDollars(read, DOLLAR, account),
  });
}

test("offered once: what is held, the press for the faucet's amount and the one call that takes it", async () => {
  const view = await viewFor(ME, { held: 5_000_000n });
  assert.equal(view.kind, "offered");
  assert.equal(view.held, "You hold 5 play dollars.");
  assert.equal(view.label, "Get 1,000 play dollars");
  assert.equal(view.amount, 1_000_000_000n);
  assert.equal(view.calls.length, 1);
  const [call] = view.calls;
  assert.equal(call.to, DOLLAR);
  assert.equal(call.value, "0x0");
  assert.equal(decodeCall(PLAY_DOLLAR_ABI, call.data)?.name, "faucet");
});

test("already taken: says so, with what is held, and offers no press", async () => {
  const view = await viewFor(ME, { takers: [ME], held: 1_005_000_000n });
  assert.deepEqual(view, {
    kind: "taken",
    held: "You hold 1,005 play dollars.",
    text: TAKEN,
  });
  assert.equal(
    TAKEN,
    "This account already took its play dollars. Each account can take them once.",
  );
});

test("another account that has not taken them is still offered the press", async () => {
  const view = await viewFor(OTHER, { takers: [ME] });
  assert.equal(view.kind, "offered");
});

test("a dollar with no play dollars to give shows no press and no figure, so nothing about play dollars stands in front of Back", async () => {
  // The dollar has no faucet (a real dollar): the node answers that the read reverted.
  const { read } = fakeChain({ balanceOf: [5_000_000n] });
  const error = await readPlayDollars(read, DOLLAR, ME).then(
    () => null,
    (e) => e,
  );
  assert.ok(error instanceof Error);
  assert.deepEqual(
    playDollarsView({
      playMoney: true,
      dollar: DOLLAR,
      read: undefined,
      error,
    }),
    { kind: "hidden" },
  );
  assert.deepEqual(
    playDollarsView({ playMoney: true, dollar: DOLLAR, read: undefined }),
    { kind: "hidden" },
  );
});

test("a read the node did not answer says so with what to do next, so the only way to money is never gone for good", () => {
  for (const error of [
    new TypeError("Failed to fetch"),
    new Error(
      "Could not reach the chain node. Check your connection and try again.",
    ),
  ]) {
    const view = playDollarsView({
      playMoney: true,
      dollar: DOLLAR,
      read: undefined,
      error,
    });
    assert.deepEqual(view, {
      kind: "failed",
      text: `${PLAY_DOLLARS_READ_FAILED} Try again in a moment.`,
    });
    assert.doesNotMatch(view.text, /did not go through|fetch/i);
  }
  assert.equal(
    PLAY_DOLLARS_READ_FAILED,
    "Your play dollars could not be read from the network. Nothing was taken.",
  );
  // Not play money: nothing, whatever the read did.
  assert.deepEqual(
    playDollarsView({
      playMoney: false,
      dollar: DOLLAR,
      read: undefined,
      error: new TypeError("Failed to fetch"),
    }),
    { kind: "hidden" },
  );
});

test("a record that does not say play money offers nothing, whatever the chain says", async () => {
  assert.deepEqual(await viewFor(ME, {}, false), { kind: "hidden" });
});

test("the words: one dollar is singular; the presses, the step's name and the notes", () => {
  assert.equal(heldWords(1_000_000n), "You hold 1 play dollar.");
  assert.equal(heldWords(0n), "You hold 0.00 play dollars.");
  assert.equal(getLabel(1_000_000_000n), "Get 1,000 play dollars");
  assert.equal(takeLabel(1_000_000_000n), "Take 1,000 play dollars");
  assert.equal(
    giveWords(1_000_000_000n),
    "You get 1,000 play dollars, once for this account. Play dollars are for trying the app: they have no value outside it.",
  );
  assert.equal(playDollarsAction(31337, DOLLAR), `faucet:31337:${DOLLAR}`);
  assert.equal(PLAY_DOLLARS_DONE, "You have your play dollars.");
  assert.equal(PLAY_DOLLARS_LOOK, "Look for your play dollars");
});
