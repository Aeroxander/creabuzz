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
