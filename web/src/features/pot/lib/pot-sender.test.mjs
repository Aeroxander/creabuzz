// Which account sends pot steps on web, and the press to the other one. Run with:
// node --experimental-strip-types --test src/features/pot/lib/pot-sender.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  potSender,
  senderSwitch,
  USE_PASSKEY_INSTEAD,
  USE_WALLET_INSTEAD,
  WALLET_ACTS,
} from "./pot-sender.ts";

const at = (over) =>
  potSender({
    saved: null,
    hasKeys: true,
    place: "ok",
    walletPresent: true,
    ...over,
  });

test("the sender: each input decides it", () => {
  // No passkey keys: the wallet, with nothing to switch to.
  assert.deepEqual(at({ hasKeys: false }), {
    kind: "wallet",
    passkeyEligible: false,
    other: null,
  });
  // Keys on the pot's network: the passkey account by default, with the wallet to switch to.
  assert.deepEqual(at({}), {
    kind: "passkey",
    passkeyEligible: true,
    other: "wallet",
  });
  // A wallet chosen here stays the sender, with the passkey account to switch to.
  assert.deepEqual(at({ saved: "wallet" }), {
    kind: "wallet",
    passkeyEligible: true,
    other: "passkey",
  });
  // A passkey account chosen here, with no keys in this browser: the wallet.
  assert.deepEqual(at({ saved: "passkey", hasKeys: false }), {
    kind: "wallet",
    passkeyEligible: false,
    other: null,
  });
  // A passkey account on another network: the wallet where there is one, never the dead end.
  assert.deepEqual(at({ place: "other-network" }), {
    kind: "wallet",
    passkeyEligible: false,
    other: null,
  });
  // ...and the passkey account (which then says its network) only where there is no wallet.
  assert.deepEqual(at({ place: "other-network", walletPresent: false }), {
    kind: "passkey",
    passkeyEligible: true,
    other: null,
  });
  // The site offers no passkey accounts.
  assert.equal(at({ place: "none" }).kind, "wallet");
  assert.equal(at({ place: "none", walletPresent: false }).kind, null);
  // A passkey account and no wallet: nothing to switch to.
  assert.equal(at({ walletPresent: false }).other, null);
});

test("the switch: says who acts and offers the other only where this browser has both", () => {
  assert.equal(senderSwitch(at({ hasKeys: false }), 84532), null);
  assert.equal(senderSwitch(at({ walletPresent: false }), 84532), null);
  const passkey = senderSwitch(at({}), 84532);
  assert.equal(passkey?.to, "wallet");
  assert.equal(passkey?.label, USE_WALLET_INSTEAD);
  assert.match(passkey?.line ?? "", /^You act with your account \(passkey/);
  const wallet = senderSwitch(at({ saved: "wallet" }), 84532);
  assert.deepEqual(wallet, {
    line: WALLET_ACTS,
    to: "passkey",
    label: USE_PASSKEY_INSTEAD,
  });
});
