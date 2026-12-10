import assert from "node:assert/strict";
import test from "node:test";

import {
  dialogDescription,
  doneNote,
  EARLIER_WAITING,
  pressLabel,
  senderLine,
  senderWords,
  standingLines,
  WALLET_WORDS,
} from "./pot-dialog-words.ts";

test("under the title: the step's description, then that nothing goes until the person says yes in the wallet", () => {
  assert.equal(
    dialogDescription("Back Harbor with dollars"),
    "Back Harbor with dollars. Nothing is sent until you press the button below and say yes in your wallet.",
  );
  assert.equal(
    dialogDescription(),
    "Nothing is sent until you press the button below and say yes in your wallet.",
  );
});

test("every dialog carries the unaudited line, the play-money line and the take-out line, each once", () => {
  for (const playMoney of [true, null, undefined, false]) {
    const lines = standingLines(playMoney);
    // A record that says it is not play money keeps the line: real money is not switched on.
    assert.deepEqual(
      lines.map((line) => line.key),
      ["unaudited", "play-money", "take-out"],
    );
    assert.deepEqual(
      lines.map((line) => line.text),
      [
        "The contracts behind these screens are new and have not been audited.",
        "This is a test network. The dollars are play money, not real money.",
        "You can take your money out any time. Nothing here promises a profit.",
      ],
    );
  }
  // The phone app's ownership line is not carried: it is wrong for the pot.
  assert.ok(!standingLines(true).some((line) => /ownership/i.test(line.text)));
});

test("the press says it is waiting while it runs, offers to look for an earlier send, else names the step", () => {
  const labels = { confirmLabel: "Back", lookLabel: "Look for your backing" };
  assert.equal(
    pressLabel({ busy: true, earlierOut: true, ...labels }),
    "Waiting for your wallet…",
  );
  assert.equal(
    pressLabel({ busy: false, earlierOut: true, ...labels }),
    "Look for your backing",
  );
  assert.equal(
    pressLabel({ busy: false, earlierOut: false, ...labels }),
    "Back",
  );
  assert.match(EARLIER_WAITING, /nothing new is sent/);
});

test("the note once it landed is the step's own, or says an earlier press landed and nothing new was sent", () => {
  assert.equal(
    doneNote({ landedDetail: "a", detail: "a", done: "Backed." }),
    "Backed.",
  );
  assert.equal(
    doneNote({
      landedDetail: "a",
      detail: "a",
      done: (own) => `Your Shares are in ${own}.`,
    }),
    `Your Shares are in ${WALLET_WORDS.own}.`,
  );
  assert.equal(
    doneNote({ landedDetail: "old", detail: "new", done: "Backed." }),
    "Your earlier step landed. Nothing new was sent.",
  );
  assert.equal(
    doneNote({
      landedDetail: undefined,
      detail: "new",
      done: "Backed.",
      doneEarlier: "Your earlier backing landed.",
    }),
    "Your earlier backing landed.",
  );
});

test("a passkey account: say yes with your passkey, its waiting label, and the money is in your account", () => {
  assert.equal(
    dialogDescription("Back Harbor with dollars", "passkey"),
    "Back Harbor with dollars. Nothing is sent until you press the button below and say yes with your passkey.",
  );
  assert.equal(
    pressLabel({
      busy: true,
      earlierOut: false,
      confirmLabel: "Back",
      lookLabel: "Look",
      sender: "passkey",
    }),
    "Waiting for your passkey…",
  );
  assert.equal(
    doneNote({
      landedDetail: "a",
      detail: "a",
      done: (own) => `Taken out. The money is in ${own}.`,
      sender: "passkey",
    }),
    "Taken out. The money is in your account.",
  );
  assert.equal(senderWords("passkey").own, "your account");
  assert.equal(senderWords().own, "your wallet");
});

test("a passkey account's dialog says the passkey is asked once and the fee is paid; a wallet's says nothing more", () => {
  assert.equal(
    senderLine("passkey", 2),
    "Your passkey is asked once, for both steps. The network fee is paid for you.",
  );
  assert.equal(senderLine("passkey", 1), "The network fee is paid for you.");
  assert.match(senderLine("passkey", 3) ?? "", /asked once, for all the steps/);
  assert.equal(senderLine("wallet", 2), null);
});
