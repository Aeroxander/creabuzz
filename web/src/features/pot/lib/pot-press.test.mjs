import assert from "node:assert/strict";
import test from "node:test";

import {
  forgetPending,
  rememberPending,
  sendKey,
} from "@creaton/core/pot/send/pending-sends.ts";
import { WalletStepError } from "@creaton/core/pot/send/wallet-types.ts";

import { RECHECK_FAILED } from "./pot-dialog-words.ts";
import { pressLatch, pressPot } from "./pot-press.ts";

// This browser's storage, stood in for: the shared sender remembers a call that is out in it.
const stored = new Map();
globalThis.localStorage = {
  getItem: (key) => (stored.has(key) ? stored.get(key) : null),
  setItem: (key, value) => stored.set(key, String(value)),
  removeItem: (key) => stored.delete(key),
};

const BACKER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const OTHER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const TREASURY = `0x${"22".repeat(20)}`;
const CALLS = [
  { to: `0x${"11".repeat(20)}`, data: "0xaa", value: "0x0" },
  { to: TREASURY, data: "0xbb", value: "0x0" },
];
const ACCOUNT_CHANGED =
  "Your wallet now shows a different account than the one this was prepared for. Nothing was sent. Close this and open it again.";

/** A sender that shows `shows`, sends as `account`, and lists what it was asked to send. */
function fakeWallet({ shows = BACKER, account = BACKER, fail } = {}) {
  const seen = { sent: [], from: [] };
  return {
    seen,
    wallet: {
      kind: "wallet",
      isAvailable: () => true,
      connectedAddress: async () => shows,
      getAddress: async () => account,
      ensureChain: async () => {},
      chainId: async () => 31337,
      async sendCalls(calls, _chainId, options) {
        seen.from.push(options?.from);
        if (fail) throw fail;
        seen.sent.push(...calls);
        options?.onSent?.(
          { hash: `0x${"9".repeat(64)}`, from: account, nonce: 0 },
          0,
        );
        return { txHash: `0x${"9".repeat(64)}`, status: "confirmed" };
      },
    },
  };
}

const press = (wallet, extra = {}) =>
  pressPot({
    wallet,
    account: BACKER,
    action: `back:31337:${TREASURY}`,
    problemAction: "back",
    chainId: 31337,
    calls: CALLS,
    detail: "25000000:0",
    ...extra,
  });

test("a press sends copies of the calls the dialog showed, through the shared sender, from the account it was read for", async () => {
  stored.clear();
  const { wallet, seen } = fakeWallet();
  const outcome = await press(wallet);
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.detail, "25000000:0");
  assert.deepEqual(seen.sent, CALLS);
  assert.ok(seen.sent.every((call, i) => call !== CALLS[i]));
  assert.deepEqual(seen.from, [BACKER]);
  // Landed: nothing is left waiting under the step.
  assert.equal(stored.size, 0);
});

test("the account shown is read again first: another account, or none, sends nothing and says so in the shared words", async () => {
  for (const shows of [OTHER, null]) {
    const { wallet, seen } = fakeWallet({ shows });
    const outcome = await press(wallet);
    // Flagged, so the page asks the wallet again before the dialog is opened again.
    assert.deepEqual(outcome, {
      ok: false,
      problem: ACCOUNT_CHANGED,
      accountChanged: true,
    });
    assert.equal(seen.from.length, 0);
  }
  // The same account written another way is the same account.
  const { wallet } = fakeWallet({
    shows: BACKER.toUpperCase().replace("0X", "0x"),
  });
  assert.equal((await press(wallet)).ok, true);
});

test("the dialog's own check runs after the account check: something that moved, or a check that failed, sends nothing", async () => {
  const order = [];
  const moved = fakeWallet();
  const outcome = await press(moved.wallet, {
    recheck: async () => {
      order.push("recheck");
      return "Your Shares changed since these numbers were read. Nothing was sent. Close this and open it again.";
    },
  });
  assert.deepEqual(outcome, {
    ok: false,
    problem:
      "Your Shares changed since these numbers were read. Nothing was sent. Close this and open it again.",
  });
  assert.equal(moved.seen.from.length, 0);

  const failed = fakeWallet();
  assert.deepEqual(
    await press(failed.wallet, {
      recheck: async () => {
        throw new Error("node down");
      },
    }),
    { ok: false, problem: RECHECK_FAILED },
  );
  assert.equal(failed.seen.from.length, 0);

  // A wallet showing another account is refused before the check is even asked.
  const other = fakeWallet({ shows: OTHER });
  await press(other.wallet, {
    recheck: async () => {
      order.push("asked anyway");
      return null;
    },
  });
  assert.deepEqual(order, ["recheck"]);

  // A check that finds nothing moved lets the step go.
  const fine = fakeWallet();
  assert.equal(
    (await press(fine.wallet, { recheck: async () => null })).ok,
    true,
  );
});

test("while an earlier send of the step is out, the check is not asked: the press looks that call up instead", async () => {
  const key = sendKey(`back:31337:${TREASURY}`, BACKER);
  rememberPending(key, {
    hash: `0x${"7".repeat(64)}`,
    index: 1,
    total: 2,
    chainId: 31337,
    at: 0,
    from: BACKER,
    nonce: 0,
    detail: "d",
  });
  const asked = [];
  const looked = [];
  const outcome = await press(fakeWallet().wallet, {
    recheck: async () => {
      asked.push("recheck");
      return "moved";
    },
    send: async (_wallet, action) => {
      looked.push(action);
      return {
        txHash: `0x${"7".repeat(64)}`,
        status: "confirmed",
        detail: "d",
      };
    },
  });
  forgetPending(key);
  assert.deepEqual(asked, []);
  assert.deepEqual(looked, [`back:31337:${TREASURY}`]);
  assert.equal(outcome.ok, true);

  // Once nothing is out, the check is asked again.
  const next = await press(fakeWallet().wallet, {
    recheck: async () => "moved",
  });
  assert.deepEqual(next, { ok: false, problem: "moved" });
});

test("a step that stops says why in the shared words, for the wallet", async () => {
  stored.clear();
  const said = (
    await press(
      fakeWallet({ fail: new WalletStepError("wrong-network", 0) }).wallet,
    )
  ).problem;
  assert.equal(
    said,
    "Your wallet is on another network. Switch it to the project's network and try again.",
  );
  const no = await press(
    fakeWallet({
      fail: new WalletStepError("failed", 0, {
        code: 4001,
        message: "User rejected",
      }),
    }).wallet,
  );
  assert.equal(no.problem, "You said no in your wallet. Nothing was sent.");
  // Only a changed account asks the page to read the wallet again.
  assert.equal("accountChanged" in no, false);
});

test("the sender's own guard finding the account changed is flagged the same as the press's check", async () => {
  stored.clear();
  const outcome = await press(
    fakeWallet({ fail: new WalletStepError("account-changed", 0) }).wallet,
  );
  assert.deepEqual(outcome, {
    ok: false,
    problem: ACCOUNT_CHANGED,
    accountChanged: true,
  });
});

test("one press at a time: a press while another runs is ignored", async () => {
  const latch = pressLatch();
  let release;
  const first = latch.run(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  assert.equal(await latch.run(async () => "second"), null);
  release("first");
  assert.equal(await first, "first");
  // Once it ended, the next press runs.
  assert.equal(await latch.run(async () => "third"), "third");
  // A press that throws frees the latch too.
  await assert.rejects(
    latch.run(async () => {
      throw new Error("boom");
    }),
  );
  assert.equal(await latch.run(async () => "fourth"), "fourth");
});
