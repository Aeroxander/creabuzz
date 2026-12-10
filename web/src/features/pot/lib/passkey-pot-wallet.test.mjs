import assert from "node:assert/strict";
import test from "node:test";

import {
  forgetSendTargets,
  knownSendTargets,
} from "@creaton/core/pot/send/send-targets.ts";

import {
  builtTargets,
  passkeyPotPlace,
  passkeyPotWallet,
  readHeld,
  recordTargets,
} from "./passkey-pot-wallet.ts";

const NETWORK = {
  chainId: 31337,
  name: "Local test network",
  launcher: `0x${"aa".repeat(20)}`,
  dollar: `0x${"dd".repeat(20)}`,
  rpcUrl: "http://127.0.0.1:8545",
  playMoney: true,
};
const NODE = "http://127.0.0.1:8545";
const KEYS = {
  credentialId: "Y3JlZGVudGlhbC0wMDAwMDE",
  publicKey: `04${"11".repeat(64)}`,
};
const TREASURY = `0x${"75".repeat(20)}`;
const SHARES = `0x${"e4".repeat(20)}`;
const ELSEWHERE = `0x${"99".repeat(20)}`;

test("the site's passkey accounts on the pot's network: the pot's node, the fee service, its sponsor", () => {
  assert.deepEqual(
    passkeyPotPlace({
      zerodev: {
        chainId: 31337,
        bundlerUrl: "https://bundler.example/rpc",
        sponsorUrl: "https://sponsor.example/rpc",
      },
      network: NETWORK,
      rpcUrl: NODE,
    }),
    {
      kind: "ok",
      settings: {
        chainId: 31337,
        rpcUrl: NODE,
        bundlerUrl: "https://bundler.example/rpc",
        sponsorUrl: "https://sponsor.example/rpc",
      },
    },
  );
  // The hosted fee service by project, as web's passkey accounts use it.
  const hosted = passkeyPotPlace({
    zerodev: { chainId: 31337, projectId: "project-1" },
    network: NETWORK,
    rpcUrl: NODE,
  });
  assert.equal(hosted.kind, "ok");
  assert.equal(
    hosted.settings.bundlerUrl,
    "https://rpc.zerodev.app/api/v3/project-1/chain/31337",
  );
  assert.equal("sponsorUrl" in hosted.settings, false);
});

test("passkey accounts on another network than the pot's are said so; no set-up, no pot network or no node is none", () => {
  const base = {
    zerodev: { chainId: 11155111, projectId: "project-1" },
    network: NETWORK,
    rpcUrl: NODE,
  };
  assert.deepEqual(passkeyPotPlace(base), { kind: "other-network" });
  assert.deepEqual(
    passkeyPotPlace({ ...base, zerodev: { projectId: "project-1" } }),
    { kind: "none" },
  );
  assert.deepEqual(passkeyPotPlace({ ...base, zerodev: { chainId: 31337 } }), {
    kind: "none",
  });
  assert.deepEqual(passkeyPotPlace({ ...base, network: null }), {
    kind: "none",
  });
  assert.deepEqual(passkeyPotPlace({ ...base, rpcUrl: null }), {
    kind: "none",
  });
});

test("the record's contracts and the build's Launcher and dollar are the places a step may go", () => {
  assert.deepEqual(
    recordTargets({
      contracts: {
        treasury: TREASURY,
        shares: SHARES,
        team: "not an address",
        dollar: NETWORK.dollar,
        pair: null,
        pause: `0x${"0f".repeat(20)}`,
        other: ELSEWHERE,
      },
    }),
    [TREASURY, SHARES, NETWORK.dollar, `0x${"0f".repeat(20)}`],
  );
  assert.deepEqual(recordTargets({}), []);
  assert.deepEqual(builtTargets(NETWORK), [NETWORK.launcher, NETWORK.dollar]);
  assert.deepEqual(builtTargets({ ...NETWORK, dollar: null }), [
    NETWORK.launcher,
  ]);
});

/** A passkey wallet whose sending part is a stand-in that counts what reaches it. */
function wallet() {
  const reached = [];
  const sent = [];
  const settings = {
    chainId: 31337,
    rpcUrl: NODE,
    bundlerUrl: "https://bundler.example/rpc",
  };
  const sender = passkeyPotWallet(settings, KEYS, NETWORK, {
    load: async (s, probe) => {
      reached.push({ settings: s, credentialId: probe.credentialId() });
      return {
        sendCalls: async (calls) => {
          sent.push(calls.length);
          return { txHash: `0x${"ab".repeat(32)}` };
        },
      };
    },
  });
  return { sender, reached, sent };
}

test("a call to a contract the page never read is refused before the passkey is asked", async () => {
  forgetSendTargets();
  const { sender, reached } = wallet();
  assert.equal(sender.kind, "passkey");
  assert.equal(sender.isAvailable(), true);
  await assert.rejects(
    sender.sendCalls([{ to: ELSEWHERE, data: "0x" }], 31337),
    (error) => error.reason === "not-known",
  );
  assert.deepEqual(reached, []);
  // Nor is a call that names another network than the pot's.
  await assert.rejects(
    sender.sendCalls([{ to: NETWORK.launcher, data: "0x" }], 1),
    (error) => error.reason === "wrong-network",
  );
  assert.deepEqual(reached, []);
});

test("the build's Launcher and dollar, and a read record's contracts, are sent to with this person's passkey", async () => {
  forgetSendTargets();
  const { sender, reached, sent } = wallet();
  await sender.sendCalls([{ to: NETWORK.dollar, data: "0x" }], 31337);
  assert.equal(reached.length, 1);
  assert.equal(reached[0].credentialId, KEYS.credentialId);
  assert.equal(reached[0].settings.rpcUrl, NODE);
  // Unknown until a record (or a holding read) named it.
  await assert.rejects(
    sender.sendCalls([{ to: TREASURY, data: "0x" }], 31337),
    (error) => error.reason === "not-known",
  );
  await readHeld(
    async () => {
      throw new Error("the node is down");
    },
    {
      chainId: 31337,
      key: "k",
      treasury: TREASURY,
      shares: SHARES,
      team: `0x${"5a".repeat(20)}`,
      vester: `0x${"a7".repeat(20)}`,
      dollar: NETWORK.dollar,
      playMoney: true,
      pauseHint: null,
    },
    `0x${"b0".repeat(20)}`,
  ).catch(() => {});
  assert.equal(knownSendTargets().has(TREASURY), true);
  // Both calls of a Back go out as one step: one send of two calls.
  await sender.sendCalls(
    [
      { to: NETWORK.dollar, data: "0x" },
      { to: TREASURY.toUpperCase().replace("0X", "0x"), data: "0x" },
    ],
    31337,
  );
  assert.deepEqual(sent, [1, 2]);
  forgetSendTargets();
});
