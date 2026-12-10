import assert from "node:assert/strict";
import test from "node:test";

import { BUILD_WORDS, gateHeld, potGate } from "./pot-gate.ts";

const NETWORK = {
  chainId: 31337,
  name: "Local test network",
  launcher: `0x${"aa".repeat(20)}`,
  dollar: null,
  rpcUrl: "http://127.0.0.1:8545",
  playMoney: true,
};
const ACCOUNT = `0x${"b0".repeat(20)}`;
const WHAT = "back this project";

/** Everything in place; a test takes one thing away. */
const ready = (patch = {}) =>
  potGate({
    network: NETWORK,
    chainId: 31337,
    walletPresent: true,
    address: ACCOUNT,
    onChain: true,
    what: WHAT,
    ...patch,
  });

test("everything in place: ready, nothing in front of the press", () => {
  assert.deepEqual(ready(), { kind: "ready" });
});

test("a build that names no pot network sends nothing, whatever the wallet says", () => {
  assert.deepEqual(ready({ network: null }), {
    kind: "no-network",
    sentence:
      "Money steps are not switched on in this version of the app, so nothing can be sent from here.",
    button: null,
  });
});

test("a build for another network than the project's sends nothing", () => {
  assert.deepEqual(ready({ chainId: 11155111 }), {
    kind: "other-network",
    sentence:
      "This version of the app is for a different test network than this project, so nothing can be sent from here.",
    button: null,
  });
  assert.equal(BUILD_WORDS["other-network"], ready({ chainId: 1 }).sentence);
});

test("no wallet in this browser: says where to open the page, and offers no press", () => {
  assert.deepEqual(ready({ walletPresent: false, address: null }), {
    kind: "no-wallet",
    sentence: "Open this page in a browser with a wallet to back this project.",
    button: null,
  });
});

test("a wallet that shares no account: one press to connect it", () => {
  assert.deepEqual(ready({ address: null, onChain: undefined }), {
    kind: "connect",
    sentence: "Connect your wallet to back this project.",
    button: {
      action: "connect",
      label: "Connect your wallet",
      busyLabel: "Waiting for your wallet…",
    },
  });
});

test("a wallet on another network: one press to switch it", () => {
  assert.deepEqual(ready({ onChain: false }), {
    kind: "wrong-network",
    sentence:
      "Your wallet is on another network. Switch it to this project's test network to back this project.",
    button: {
      action: "switch",
      label: "Switch network",
      busyLabel: "Waiting for your wallet…",
    },
  });
});

test("the wallet's network not known yet: a sentence and no press", () => {
  assert.deepEqual(ready({ onChain: undefined }), {
    kind: "checking",
    sentence: "Checking your wallet's network…",
    button: null,
  });
});

test("the order is the phone app's: the build first, then the wallet, the account, the network", () => {
  const nothing = {
    network: null,
    walletPresent: false,
    address: null,
    onChain: false,
  };
  assert.equal(ready(nothing).kind, "no-network");
  assert.equal(ready({ ...nothing, network: NETWORK }).kind, "no-wallet");
  assert.equal(
    ready({ ...nothing, network: NETWORK, walletPresent: true }).kind,
    "connect",
  );
  assert.equal(
    ready({
      ...nothing,
      network: NETWORK,
      walletPresent: true,
      address: ACCOUNT,
    }).kind,
    "wrong-network",
  );
});

test("a dialog open when the wallet stops sharing its account stays, says so, and offers to connect again", () => {
  assert.deepEqual(
    gateHeld({
      state: ready({ address: null, onChain: undefined }),
      dialogsOpen: 1,
      wasReady: true,
    }),
    {
      sentence:
        "Your wallet is no longer connected to this page, so nothing can be sent from it. Connect it again to go on, or close this.",
      button: {
        action: "connect",
        label: "Connect your wallet",
        busyLabel: "Waiting for your wallet…",
      },
    },
  );
});

test("a dialog open when the wallet moves network stays, and offers to switch back", () => {
  const held = gateHeld({
    state: ready({ onChain: false }),
    dialogsOpen: 2,
    wasReady: true,
  });
  assert.equal(
    held?.sentence,
    "Your wallet moved to another network, so nothing can be sent from it. Switch it back to this project's test network to go on, or close this.",
  );
  assert.equal(held?.button?.action, "switch");
  // Not known yet: its own sentence, and nothing to press.
  assert.deepEqual(
    gateHeld({
      state: ready({ onChain: undefined }),
      dialogsOpen: 1,
      wasReady: true,
    }),
    { sentence: "Checking your wallet's network…", button: null },
  );
});

test("nothing is held while ready, with no dialog open, or before the gate was ever ready", () => {
  const lost = ready({ address: null });
  assert.equal(
    gateHeld({ state: ready(), dialogsOpen: 1, wasReady: true }),
    null,
  );
  assert.equal(gateHeld({ state: lost, dialogsOpen: 0, wasReady: true }), null);
  assert.equal(
    gateHeld({ state: lost, dialogsOpen: 1, wasReady: false }),
    null,
  );
});

// The passkey account as the sender: its own four states stand in front of the press, and the wallet's never do.

test("a passkey account on another network than the project: a sentence that says so, and no press", () => {
  assert.deepEqual(
    ready({ passkey: "other-network", address: null, walletPresent: false }),
    {
      kind: "account-other-network",
      sentence:
        "Your passkey account is on a different network than this project, so nothing can be sent from it. Open this page in a browser with a wallet to back this project.",
      button: null,
    },
  );
});

test("a passkey account whose address is being worked out: a sentence, and nothing to press yet", () => {
  assert.deepEqual(ready({ passkey: "reading", address: null }), {
    kind: "account-reading",
    sentence: "Finding your account…",
    button: null,
  });
});

test("a passkey account whose address could not be worked out: Try again", () => {
  const expected = {
    kind: "account-unreadable",
    sentence:
      "Your account could not be found just now, so nothing can be sent from it. Try again in a moment.",
    button: {
      action: "retry",
      label: "Try again",
      busyLabel: "Finding your account…",
    },
  };
  assert.deepEqual(ready({ passkey: "unreadable", address: null }), expected);
  // "ok" with no address is never ready: nothing is sent from an account the page does not know.
  assert.deepEqual(ready({ passkey: "ok", address: null }), expected);
});

test("a passkey account the network gives another address for: nothing is sent, and no press", () => {
  const state = ready({ passkey: "mismatch", address: null });
  assert.equal(state.kind, "account-mismatch");
  assert.equal(state.button, null);
  assert.equal(
    state.sentence,
    "The network gave a different address for your account than the one your passkey makes, so nothing is sent from it. Try again later, or open this page in a browser with a wallet.",
  );
});

test("a wallet in the browser too: no sentence asks for a browser with a wallet, each points to the wallet instead", () => {
  const too = (passkey) =>
    ready({ passkey, address: null, walletToo: true }).sentence;
  for (const passkey of ["other-network", "mismatch", "unreadable"]) {
    assert.doesNotMatch(too(passkey), /browser with a wallet/);
    assert.match(too(passkey), /[Uu]se your browser wallet instead/);
  }
  assert.equal(
    too("mismatch"),
    "The network gave a different address for your account than the one your passkey makes, so nothing is sent from it. Use your browser wallet instead, or try again later.",
  );
  assert.equal(
    too("other-network"),
    "Your passkey account is on a different network than this project, so nothing can be sent from it. Use your browser wallet instead to back this project.",
  );
  // Try again stays the gate's one press; the switch to the wallet is the sender line's, so no label has two owners.
  const unreadable = ready({
    passkey: "unreadable",
    address: null,
    walletToo: true,
  });
  assert.equal(unreadable.button?.label, "Try again");
  assert.equal(
    unreadable.sentence,
    "Your account could not be found just now, so nothing can be sent from it. Try again in a moment, or use your browser wallet instead.",
  );
  assert.equal(
    ready({ passkey: "mismatch", address: null, walletToo: true }).button,
    null,
  );
});

test("a passkey account with its address is ready, whatever a wallet in the browser says", () => {
  assert.deepEqual(
    ready({ passkey: "ok", walletPresent: false, onChain: false }),
    { kind: "ready" },
  );
  // The build still comes first: a passkey account sends nothing on a build with no pot network.
  assert.equal(ready({ passkey: "ok", network: null }).kind, "no-network");
});

test("a dialog open when the passkey account can no longer be found stays, and says so with Try again", () => {
  const held = gateHeld({
    state: ready({ passkey: "unreadable", address: null }),
    dialogsOpen: 1,
    wasReady: true,
  });
  assert.equal(held?.button?.label, "Try again");
  assert.match(held?.sentence ?? "", /could not be found just now/);
});
