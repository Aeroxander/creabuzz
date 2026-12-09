// Every refusal the pot's contracts can give has its own sentence, and the sender's stops read the same in every client.
// The phone app and web both show what `potProblem` returns, so this binds the words they share. Run with:
// node --experimental-strip-types --test src/pot/words/pot-copy.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { encodeParameters, selectorOf } from "../../launchpad/evmAbi.ts";
import { walletError } from "../../launchpad/wallet-errors.ts";
import { abiTypeOf, signatureOf } from "../abi-codec.ts";
import {
  EARLIER_GRANTS_ABI,
  HOLDER_PAUSE_ABI,
  LAUNCHER_ABI,
  PAIR_ABI,
  PLAY_DOLLAR_ABI,
  SHARE_TOKEN_ABI,
  TASK_BOOK_ABI,
  TREASURY_ABI,
  VESTER_ABI,
} from "../abis.generated.ts";
import { WalletStepError } from "../send/wallet-types.ts";
import { STORAGE_NETWORK_ABI } from "../../storage/abis.generated.ts";
import {
  POT_ERROR_NAMES,
  STORAGE_ERROR_NAMES,
  potFallback,
  potProblem,
  potReadProblem,
  potRefusalOf,
} from "./pot-copy.ts";

// The task book's refusals bubble through the Treasury, so the book's ABI is read as well as the Treasury's.
const ABIS = [
  TREASURY_ABI,
  TASK_BOOK_ABI,
  VESTER_ABI,
  LAUNCHER_ABI,
  PAIR_ABI,
  SHARE_TOKEN_ABI,
  PLAY_DOLLAR_ABI,
  HOLDER_PAUSE_ABI,
  EARLIER_GRANTS_ABI,
];
// Keeping a video stored opens storage deals, whose refusals are read with the pot's.
const STORAGE_ABIS = [STORAGE_NETWORK_ABI];

/** The steps a backer or a founder takes on web and the phone app; each must name what happened for every refusal. */
const ACTIONS = [
  "back",
  "take-out",
  "take-out-team",
  "launch",
  "draw",
  "check-in",
  "keep",
];

/**
 * Refusals that are meant to read as the plain "did not go through" line for an action, as `error action`. Empty today:
 * every refusal has its own words. An entry here must really fall back, so the list cannot go stale.
 */
const FALLS_BACK_ON_PURPOSE = new Set([]);

/** Every custom error in the nine pot ABIs and the storage network's, as the generated files have them. */
const errorsOf = (abis) =>
  abis.flatMap((abi) => abi.filter((item) => item.type === "error"));
const POT_ERRORS = errorsOf(ABIS);
const ERRORS = errorsOf([...ABIS, ...STORAGE_ABIS]);

/** Revert data for an error, its arguments filled with a small number or an account. */
function revertData(item) {
  const inputs = item.inputs ?? [];
  const values = inputs.map((i) =>
    i.type === "address" ? `0x${"0".repeat(39)}1` : 7n,
  );
  return (
    selectorOf(signatureOf(item)) +
    encodeParameters(inputs.map(abiTypeOf), values).slice(2)
  );
}

/** A provider's refusal carrying `data`, wrapped the way the sender reports a send that failed. */
const refused = (data) =>
  new WalletStepError("failed", 0, {
    code: -32603,
    message: "execution reverted",
    data: { data },
  });

test("the ABIs have errors, and each error name has words (and no words lack an error)", () => {
  assert.ok(
    POT_ERRORS.length > 50,
    `only ${POT_ERRORS.length} errors in the ABIs`,
  );
  const names = [...new Set(POT_ERRORS.map((e) => e.name))].sort();
  assert.deepEqual(names, [...POT_ERROR_NAMES].sort());
  // The storage network's own errors (those no pot contract has) have words of their own.
  const storage = [...new Set(errorsOf(STORAGE_ABIS).map((e) => e.name))]
    .filter((name) => !names.includes(name))
    .sort();
  assert.ok(storage.length > 10, `only ${storage.length} storage errors`);
  assert.deepEqual(storage, [...STORAGE_ERROR_NAMES].sort());
});

test("every error, for every action, says something plain and specific, not the fallback line", () => {
  for (const item of ERRORS)
    for (const action of ACTIONS) {
      const where = `${item.name} ${action}`;
      const sentence = potProblem(refused(revertData(item)), action);
      if (FALLS_BACK_ON_PURPOSE.has(where)) {
        assert.equal(
          sentence,
          potFallback(action),
          `${where} is listed as falling back`,
        );
        continue;
      }
      assert.notEqual(
        sentence,
        potFallback(action),
        `${where} falls through to the fallback`,
      );
      assert.ok(sentence.length > 20, where);
      assert.match(sentence, /[.!]$/, where);
      // No contract name, code, hex or camel-case word reaches a person.
      assert.ok(!sentence.includes(item.name), `${where}: names the error`);
      assert.doesNotMatch(sentence, /0x[0-9a-f]/i, where);
      assert.doesNotMatch(sentence, /[a-z][A-Z]/, where);
      assert.doesNotMatch(sentence, /\b(revert|ERC|nsec|wei)\b/i, where);
      assert.ok(!sentence.includes("undefined"), where);
      assert.ok(!sentence.includes("NaN"), where);
    }
});

test("each error is read back from its own data", () => {
  for (const item of ERRORS)
    assert.equal(potRefusalOf(refused(revertData(item)))?.name, item.name);
});

/** The data for the first error named `name` in the ABIs. */
function dataOf(name) {
  const item = ERRORS.find((e) => e.name === name);
  if (!item) throw new Error(`${name} is gone from the ABIs`);
  return revertData(item);
}

test("the price moved: Back says so, word for word", () => {
  assert.equal(
    potProblem(refused(dataOf("TooFewShares")), "back"),
    "The price moved while you were deciding, so you would get fewer Shares than the sheet showed. Nothing was taken. Look at the new numbers and press again.",
  );
});

test("the project's money moved: Take out says so, word for word", () => {
  assert.equal(
    potProblem(refused(dataOf("TooLittleCash")), "take-out"),
    "The project's money moved while you were deciding, so you would get less than the sheet showed. Nothing was taken out. Look at the new number and press again.",
  );
});

test("a closed door, from its data or from the node's own words", () => {
  const words =
    "This project is not taking new backers right now: the person who runs it closed the door, or has not checked in lately. Nothing was taken.";
  assert.equal(potProblem(refused(dataOf("DoorShut")), "back"), words);
  assert.equal(
    potProblem(new Error("execution reverted: DoorShut()"), "back"),
    words,
  );
});

test("a person who said no is told nothing was sent", () => {
  const no = "You said no in your wallet. Nothing was sent.";
  assert.equal(
    potProblem(new WalletStepError("failed", 0, { code: 4001 }), "take-out"),
    no,
  );
  assert.equal(potProblem(walletError({ code: 4001 }), "back"), no);
});

test("the sender's own stops read the same for every action", () => {
  for (const action of ACTIONS) {
    assert.equal(
      potProblem(new WalletStepError("pending", 0), action),
      "Your wallet sent it, but it has not landed yet. Press again in a few minutes to look for it: it is not sent a second time while it may still land.",
    );
    assert.equal(
      potProblem(new WalletStepError("wrong-network", 0), action),
      "Your wallet is on another network. Switch it to the project's network and try again.",
    );
    assert.equal(
      potProblem(new WalletStepError("account-changed", 0), action),
      "Your wallet now shows a different account than the one this was prepared for. Nothing was sent. Close this and open it again.",
    );
    assert.equal(
      potProblem(new WalletStepError("replaced", 0), action),
      "Your wallet sent this again as another call (sped up or cancelled), so it cannot be looked up here. Look in your wallet's activity: if it went through, the numbers here show it soon. If it did not, press again to send it.",
    );
    assert.match(
      potProblem(new WalletStepError("no-wallet", 0), action),
      /no wallet in this browser/,
    );
  }
});

test("a passkey account is called the account, not a wallet", () => {
  const stop = new WalletStepError("pending", 0);
  stop.sender = "passkey";
  assert.equal(
    potProblem(stop, "back"),
    "It was sent, but it has not landed yet. Press again in a few minutes to look for it: it is not sent a second time while it may still land.",
  );
  const no = new WalletStepError("failed", 0, { code: 4001 });
  no.sender = "passkey";
  assert.equal(
    potProblem(no, "back"),
    "You said no in your account. Nothing was sent.",
  );
});

test("what it does not know gets the plain line, naming the step and promising nothing changed", () => {
  assert.equal(
    potProblem(new Error("socket hang up"), "take-out"),
    "Taking out your Shares did not go through. Nothing changed. Try again.",
  );
  assert.equal(potProblem(undefined, "back"), potFallback("back"));
});

test("a read that failed never says a step did not go through: only a contract's own refusal is said", () => {
  for (const error of [
    new TypeError("Failed to fetch"),
    new Error("socket hang up"),
    undefined,
  ])
    for (const action of ["take-out", "back", "faucet"]) {
      const said = potReadProblem(error, action);
      assert.equal(said, "Try again in a moment.");
      assert.doesNotMatch(said, /did not go through/);
    }
  // A read can meet a real refusal: that one keeps its sentence.
  const wound = new Error("execution reverted: AlreadyWoundDown()");
  assert.equal(
    potReadProblem(wound, "take-out"),
    potProblem(wound, "take-out"),
  );
  assert.match(potReadProblem(wound, "take-out"), /wound down/);
});

/** The data for the storage network's error `name`. */
function storageDataOf(name) {
  const item = errorsOf(STORAGE_ABIS).find((e) => e.name === name);
  if (!item) throw new Error(`${name} is gone from the storage network's ABI`);
  return revertData(item);
}

test("keeping a video stored: the payer's refusals say what happened, and that nothing more was paid", () => {
  assert.equal(
    potProblem(refused(storageDataOf("FileDenied")), "keep"),
    "This file was taken down, so it cannot be kept. Nothing more was paid.",
  );
  assert.match(
    potProblem(refused(storageDataOf("BadDeal")), "keep"),
    /did not take these terms.*Nothing more was paid/,
  );
  assert.match(
    potProblem(refused(storageDataOf("TokenMisbehaved")), "keep"),
    /different amount than asked, so the file was not kept\. Nothing more was paid/,
  );
  // the same refusal while backing a project keeps the pot's own words
  assert.equal(
    potProblem(refused(storageDataOf("TokenMisbehaved")), "back"),
    "The dollar moved a different amount than asked, so nothing changed.",
  );
  assert.equal(
    potProblem(new Error("execution reverted: FileDenied()"), "keep"),
    "This file was taken down, so it cannot be kept. Nothing more was paid.",
  );
  assert.equal(
    potRefusalOf(refused(storageDataOf("NoFreeSeat")))?.name,
    "NoFreeSeat",
  );
});

test("keeping says its own plain line when it knows nothing more, and a no in the wallet sent nothing", () => {
  const fallback =
    "Keeping the video stored did not go through. Nothing more was paid. Try again.";
  assert.equal(potFallback("keep"), fallback);
  assert.equal(potProblem(new Error("socket hang up"), "keep"), fallback);
  assert.equal(
    potProblem(new WalletStepError("failed", 0, { code: 4001 }), "keep"),
    "You said no in your wallet. Nothing was sent.",
  );
});
