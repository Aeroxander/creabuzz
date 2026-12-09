// One file's press, as the keep hook builds it (`keepPressInput`, `keepStillNeeded`), through the real shared press and
// sender: what it is named and sent as, and that a landed approval of another amount is never reused.
// Run with: node --experimental-strip-types --test src/features/storage/lib/keep-press.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import {
  pendingSend,
  rememberPending,
  sendKey,
} from "@creaton/core/pot/send/pending-sends.ts";
import { dealCost } from "@creaton/core/storage/deal.ts";
import { openDealCalls } from "@creaton/core/storage/network-calls.ts";

import { pressPot } from "../../pot/lib/pot-press.ts";
import { KEPT_MEANWHILE } from "./keep-copy.ts";
import {
  keepAction,
  keepDetail,
  keepPressInput,
  keepStillNeeded,
} from "./keep-run.ts";

// This browser's storage, stood in for: the shared sender remembers a call that is out in it.
const stored = new Map();
globalThis.localStorage = {
  getItem: (key) => (stored.has(key) ? stored.get(key) : null),
  setItem: (key, value) => stored.set(key, String(value)),
  removeItem: (key) => stored.delete(key),
};

const ME = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const NETWORK = `0x${"ab".repeat(20)}`;
const DOLLAR = `0x${"cd".repeat(20)}`;
const HASH = "ee".repeat(32);
const OPENING = { file: `0x${HASH}`, tree: `0x${"12".repeat(32)}`, size: 5000 };
const YEAR = { seats: 2, periods: 365, price: 9n };
const MONTH = { seats: 2, periods: 31, price: 9n };
const fileOn = (terms) => ({
  part: { hash: HASH, bytes: 5000 },
  terms,
  opening: OPENING,
});

/** A browser wallet: sends one call at a time, says what an earlier call came to, and lists what it sent. */
function fakeWallet({ outcome = "landed" } = {}) {
  const sent = [];
  return {
    sent,
    wallet: {
      kind: "wallet",
      isAvailable: () => true,
      connectedAddress: async () => ME,
      getAddress: async () => ME,
      ensureChain: async () => {},
      chainId: async () => 31337,
      outcomeOf: async () => outcome,
      async sendCalls(calls, _chainId, options) {
        for (const [i, call] of calls.entries()) {
          sent.push(call);
          options?.onSent?.(
            {
              hash: `0x${String(sent.length).repeat(64).slice(0, 64)}`,
              from: ME,
              nonce: i,
            },
            i,
          );
        }
        return { txHash: `0x${"9".repeat(64)}`, status: "confirmed" };
      },
    },
  };
}

const input = (wallet, terms, extra = {}) =>
  keepPressInput({
    wallet,
    account: ME,
    chainId: 31337,
    network: NETWORK,
    dollar: DOLLAR,
    file: fileOn(terms),
    stillNeeded: async () => true,
    landedFrom: async () => false,
    ...extra,
  });

test("a file's press is its approve and open, named for the file, for the amount it approves", () => {
  const press = input(fakeWallet().wallet, YEAR);
  assert.equal(press.action, keepAction(HASH));
  assert.equal(press.action, `keep:${HASH}`);
  assert.equal(press.problemAction, "keep");
  assert.equal(press.detail, dealCost(YEAR).toString());
  assert.equal(press.detail, keepDetail(YEAR));
  assert.deepEqual(
    press.calls,
    openDealCalls({
      dollar: DOLLAR,
      network: NETWORK,
      opening: OPENING,
      terms: YEAR,
    }),
  );
});

test("a landed approval for another amount is not reused: the step is sent whole again", async () => {
  stored.clear();
  const key = sendKey(keepAction(HASH), ME);
  // The approval for a year landed; the open was never signed (the tab closed during its prompt). The record carries
  // what that press was for, as the shared sender keeps it.
  const year = input(fakeWallet().wallet, YEAR).detail;
  rememberPending(key, {
    hash: `0x${"7".repeat(64)}`,
    index: 0,
    total: 2,
    chainId: 31337,
    at: 0,
    from: ME,
    nonce: 0,
    ...(year === undefined ? {} : { detail: year }),
  });
  const { wallet, sent } = fakeWallet();
  const outcome = await pressPot(input(wallet, MONTH));
  assert.equal(outcome.ok, true);
  assert.deepEqual(
    sent,
    openDealCalls({
      dollar: DOLLAR,
      network: NETWORK,
      opening: OPENING,
      terms: MONTH,
    }),
    "approve for the month's cost, then open",
  );
  assert.equal(pendingSend(key), null);
});

test("a landed approval for the same amount is reused: only the open goes", async () => {
  stored.clear();
  const key = sendKey(keepAction(HASH), ME);
  rememberPending(key, {
    hash: `0x${"7".repeat(64)}`,
    index: 0,
    total: 2,
    chainId: 31337,
    at: 0,
    from: ME,
    nonce: 0,
    detail: keepDetail(MONTH),
  });
  const { wallet, sent } = fakeWallet();
  assert.equal((await pressPot(input(wallet, MONTH))).ok, true);
  const calls = openDealCalls({
    dollar: DOLLAR,
    network: NETWORK,
    opening: OPENING,
    terms: MONTH,
  });
  assert.deepEqual(sent, [calls[1]]);
});

test("a file kept meanwhile is not sent, and a call of its step still remembered as out is forgotten", async () => {
  stored.clear();
  const key = sendKey(keepAction(HASH), ME);
  rememberPending(key, {
    hash: `0x${"7".repeat(64)}`,
    index: 0,
    total: 2,
    chainId: 31337,
    at: 0,
    from: ME,
    nonce: 0,
    detail: keepDetail(MONTH),
  });
  const stillNeeded = keepStillNeeded({
    account: ME,
    check: async () => false,
  });
  assert.equal(await stillNeeded(fileOn(MONTH)), false);
  assert.equal(pendingSend(key), null, "forgotten");
  // still needed: the record stays for the press to look up
  rememberPending(key, {
    hash: `0x${"7".repeat(64)}`,
    index: 0,
    total: 2,
    chainId: 31337,
    at: 0,
    from: ME,
    nonce: 0,
  });
  assert.equal(
    await keepStillNeeded({ account: ME, check: async () => true })(
      fileOn(MONTH),
    ),
    true,
  );
  assert.notEqual(pendingSend(key), null);
  // the press's own check says so, with nothing sent
  stored.clear();
  const { wallet, sent } = fakeWallet();
  const outcome = await pressPot(
    input(wallet, MONTH, { stillNeeded: async () => false }),
  );
  assert.deepEqual(outcome, { ok: false, problem: KEPT_MEANWHILE });
  assert.deepEqual(sent, []);
});
