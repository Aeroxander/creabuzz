// A money step whose call went out but has not landed is looked up, never sent a second time on a guess: the call may
// have been sped up in the wallet (a new hash, the same nonce), the wallet may now send from another account, or the
// amount may have changed. Run with:
// node --experimental-strip-types --test src/pot/send/send-step.test.mjs
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

import { injectedWallet } from "./injected-wallet.ts";
import { forgetPending, pendingSend, sendKey } from "./pending-sends.ts";
import { sendStep } from "./send-step.ts";
import { WalletStepError } from "./wallet-types.ts";

// This browser's storage, stood in for: what the step remembers must be there after a reload.
const STORAGE_KEY = "creaton.money.pending";
const stored = new Map();
globalThis.localStorage = {
  getItem: (key) => (stored.has(key) ? stored.get(key) : null),
  setItem: (key, value) => stored.set(key, String(value)),
  removeItem: (key) => stored.delete(key),
};

const BACKER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const OTHER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const DOLLAR = `0x${"11".repeat(20)}`;
const TREASURY = `0x${"22".repeat(20)}`;
const ACTION = `back:31337:${TREASURY}`;
const KEY = sendKey(ACTION, BACKER);
const DOLLARS_25 = "25000000";
const EARLIER = `0x${"7".repeat(64)}`;
const FRESH = `0x${"9".repeat(64)}`;

/** A Back as two calls: allow the dollars, then join. */
const approve = { to: DOLLAR, data: "0xaa", value: "0x0" };
const join = { to: TREASURY, data: "0xbb", value: "0x0" };
const isJoin = (call) => call.to === TREASURY;

/**
 * A sender that records what it was asked; `outcome` answers a look at an earlier call, `send` stands in for sending.
 * It is on the network it was last asked to be on, unless `on` says where it really is (a number, or a function that
 * may throw).
 */
function fakeWallet({
  account = BACKER,
  outcome = "unknown",
  send,
  atomic,
  on,
} = {}) {
  const seen = { sent: [], lookedUp: [], chains: [], options: [] };
  const wallet = {
    account,
    ...(atomic
      ? {
          capabilities: {
            signsMessages: true,
            atomicBatch: true,
            feeSponsored: true,
          },
        }
      : {}),
    isAvailable: () => true,
    connectedAddress: async () => wallet.account,
    getAddress: async () => wallet.account,
    ensureChain: async (chainId) => {
      seen.chains.push(chainId);
    },
    chainId: async () =>
      typeof on === "function" ? on() : (on ?? seen.chains.at(-1)),
    outcomeOf: async (sent) => {
      seen.lookedUp.push(sent);
      const answer = typeof outcome === "function" ? outcome(sent) : outcome;
      if (answer instanceof Error) throw answer;
      return answer;
    },
    sendCalls: async (calls, chainId, options) => {
      seen.options.push(options);
      seen.sent.push(
        ...calls.map((call) => ({ ...call, from: wallet.account })),
      );
      if (send) return send(calls, chainId, options);
      return { txHash: FRESH, status: "confirmed" };
    },
  };
  return { wallet, seen };
}

const back = (extra = {}) => ({
  chainId: 31337,
  build: () => [approve, join],
  detail: DOLLARS_25,
  ...extra,
});

/**
 * A Back's join sent earlier whose outcome is still to be looked up, as a page that has just been loaded finds it: written
 * into the browser's storage by hand, never through this page's own memory. Every "earlier send" test below therefore
 * starts from "storage holds a waiting call, this page never saw it sent".
 */
function earlierJoin(change = {}) {
  stored.set(
    STORAGE_KEY,
    JSON.stringify({
      [KEY]: {
        hash: EARLIER,
        index: 1,
        total: 2,
        chainId: 31337,
        at: 1_700_000_000,
        from: BACKER,
        nonce: 4,
        detail: DOLLARS_25,
        ...change,
      },
    }),
  );
}

const caught = (promise) =>
  promise.then(
    () => null,
    (error) => error,
  );

beforeEach(() => {
  forgetPending(KEY);
  forgetPending(sendKey(ACTION, OTHER));
  stored.clear();
});

test("with nothing waiting, switches to the project's network, builds, sends every call and reports the amount", async () => {
  const order = [];
  const { wallet, seen } = fakeWallet();
  const ensure = wallet.ensureChain;
  wallet.ensureChain = async (id) => {
    order.push("network");
    return ensure(id);
  };
  const result = await sendStep(
    wallet,
    ACTION,
    back({
      build: (w) => {
        order.push("build");
        assert.equal(w, wallet);
        return [approve, join];
      },
    }),
  );
  assert.deepEqual(result, {
    txHash: FRESH,
    status: "confirmed",
    detail: DOLLARS_25,
  });
  // On the right network before anything is read for the calls.
  assert.deepEqual(order, ["network", "build"]);
  assert.deepEqual(seen.chains, [31337]);
  assert.equal(seen.sent.length, 2);
  assert.equal(pendingSend(KEY), null);
});

test("a call that did not land in time is remembered with who sent it, its nonce, its place and its amount", async () => {
  const { wallet } = fakeWallet({
    send: () => {
      throw new WalletStepError("pending", 1, undefined, EARLIER, {
        from: BACKER,
        nonce: 1,
      });
    },
  });
  const error = await caught(sendStep(wallet, ACTION, back()));
  assert.equal(error.reason, "pending");
  const kept = pendingSend(KEY);
  assert.deepEqual(
    { ...kept, at: 0 },
    {
      hash: EARLIER,
      index: 1,
      total: 2,
      chainId: 31337,
      at: 0,
      from: BACKER,
      nonce: 1,
      detail: DOLLARS_25,
    },
  );
  // Kept in the browser's storage under the one name both clients use, so a reload does not forget it.
  assert.deepEqual(JSON.parse(stored.get("creaton.money.pending"))[KEY], kept);
});

test("an earlier send that has not landed is looked up, not sent again", async () => {
  earlierJoin();
  const { wallet, seen } = fakeWallet({ outcome: "waiting" });
  let built = 0;
  const error = await caught(
    sendStep(
      wallet,
      ACTION,
      back({
        build: () => {
          built += 1;
          return [approve, join];
        },
      }),
    ),
  );
  assert.ok(error instanceof WalletStepError);
  assert.equal(error.reason, "pending");
  assert.equal(error.hash, EARLIER);
  assert.equal(error.landed, 1);
  assert.deepEqual(
    seen.lookedUp.map((s) => [s.hash, s.from, s.nonce]),
    [[EARLIER, BACKER, 4]],
  );
  assert.equal(seen.sent.length, 0);
  assert.equal(built, 0);
  // Still remembered: the next press looks again.
  assert.equal(pendingSend(KEY)?.hash, EARLIER);
});

test("a look-up that fails is 'not landed yet', never a reason to send again", async () => {
  earlierJoin();
  const down = new Error("connection dropped");
  const { wallet, seen } = fakeWallet({ outcome: down });
  const error = await caught(sendStep(wallet, ACTION, back()));
  assert.equal(error.reason, "pending");
  assert.equal(error.cause, down);
  assert.equal(seen.sent.length, 0);
  assert.equal(pendingSend(KEY)?.hash, EARLIER);
});

test("an earlier send is looked up on the network it was sent on", async () => {
  earlierJoin({ chainId: 84532 });
  const { wallet, seen } = fakeWallet({ outcome: "waiting" });
  await caught(sendStep(wallet, ACTION, back()));
  assert.deepEqual(seen.chains, [84532]);
});

test("an earlier send that landed is reported, with its own amount, and nothing is sent", async () => {
  earlierJoin({ detail: "20000000" });
  const { wallet, seen } = fakeWallet({ outcome: "landed" });
  const result = await sendStep(wallet, ACTION, back());
  assert.deepEqual(result, {
    txHash: EARLIER,
    status: "confirmed",
    detail: "20000000",
  });
  assert.equal(seen.sent.length, 0);
  assert.equal(pendingSend(KEY), null);
});

for (const outcome of ["unknown", "reverted"])
  test(`sends afresh once the network says the earlier call was ${outcome === "unknown" ? "never seen, nor another in its place" : "refused"}`, async () => {
    earlierJoin();
    const { wallet, seen } = fakeWallet({ outcome });
    const result = await sendStep(wallet, ACTION, back());
    assert.equal(result.txHash, FRESH);
    assert.equal(seen.sent.length, 2);
    assert.equal(seen.sent.filter(isJoin).length, 1);
    assert.equal(pendingSend(KEY), null);
  });

test("a replaced call asks the step whether it took effect: found means nothing is sent again", async () => {
  earlierJoin();
  const { wallet, seen } = fakeWallet({ outcome: "replaced" });
  const asked = [];
  const result = await sendStep(
    wallet,
    ACTION,
    back({
      confirm: async (w, from, earlier) => {
        asked.push([w === wallet, from, earlier.hash, earlier.detail]);
        return true;
      },
    }),
  );
  assert.deepEqual(asked, [[true, BACKER, EARLIER, DOLLARS_25]]);
  assert.deepEqual(result, {
    txHash: EARLIER,
    status: "confirmed",
    detail: DOLLARS_25,
  });
  assert.equal(seen.sent.length, 0);
  assert.equal(pendingSend(KEY), null);
});

test("a replaced call that did not take effect (the wallet cancelled it) is sent afresh, once", async () => {
  earlierJoin();
  const { wallet, seen } = fakeWallet({ outcome: "replaced" });
  const result = await sendStep(
    wallet,
    ACTION,
    back({ confirm: async () => false }),
  );
  assert.equal(result.txHash, FRESH);
  assert.equal(seen.sent.length, 2);
  assert.equal(seen.sent.filter(isJoin).length, 1);
});

test("a replaced call whose effect cannot be read right now stays waiting", async () => {
  earlierJoin();
  const { wallet, seen } = fakeWallet({ outcome: "replaced" });
  const down = new Error("no answer");
  const error = await caught(
    sendStep(
      wallet,
      ACTION,
      back({
        confirm: async () => {
          throw down;
        },
      }),
    ),
  );
  assert.equal(error.reason, "pending");
  assert.equal(error.cause, down);
  assert.equal(seen.sent.length, 0);
  assert.equal(pendingSend(KEY)?.hash, EARLIER);
});

test("a step that cannot read whether a replaced call took effect does not send again, and says it was replaced", async () => {
  earlierJoin();
  const { wallet, seen } = fakeWallet({ outcome: "replaced" });
  const error = await caught(
    sendStep(wallet, ACTION, back({ confirm: undefined })),
  );
  assert.ok(error instanceof WalletStepError);
  assert.equal(error.reason, "replaced");
  assert.equal(seen.sent.length, 0);
});

test("a landed approval for the same amount is skipped: only the join is sent", async () => {
  earlierJoin({ hash: `0x${"8".repeat(64)}`, index: 0 });
  const { wallet, seen } = fakeWallet({ outcome: "landed" });
  const result = await sendStep(wallet, ACTION, back());
  assert.equal(result.txHash, FRESH);
  assert.deepEqual(
    seen.sent.map((c) => c.to),
    [TREASURY],
  );
});

test("a landed approval of another amount is not counted: the new amount is approved again", async () => {
  earlierJoin({ hash: `0x${"8".repeat(64)}`, index: 0, detail: "20000000" });
  const { wallet, seen } = fakeWallet({ outcome: "landed" });
  await sendStep(wallet, ACTION, back());
  assert.deepEqual(
    seen.sent.map((c) => c.to),
    [DOLLAR, TREASURY],
  );
});

test("after a skipped approval, a join that does not land is remembered as the second call of two", async () => {
  earlierJoin({ hash: `0x${"8".repeat(64)}`, index: 0 });
  const { wallet } = fakeWallet({
    outcome: "landed",
    // The sender saw one call, so it says none landed before it.
    send: () => {
      throw new WalletStepError("pending", 0, undefined, FRESH, {
        from: BACKER,
        nonce: 5,
      });
    },
  });
  const error = await caught(sendStep(wallet, ACTION, back()));
  assert.equal(error.reason, "pending");
  assert.equal(error.landed, 1);
  assert.equal(error.hash, FRESH);
  const kept = pendingSend(KEY);
  assert.equal(kept.hash, FRESH);
  assert.equal(kept.index, 1);
  assert.equal(kept.total, 2);
  assert.equal(kept.nonce, 5);
});

test("a waiting call is kept per sending account: another account sends its own backing", async () => {
  earlierJoin();
  const { wallet, seen } = fakeWallet({ account: OTHER, outcome: "waiting" });
  const result = await sendStep(wallet, ACTION, back());
  assert.equal(result.txHash, FRESH);
  assert.equal(seen.lookedUp.length, 0);
  assert.equal(seen.sent.filter((c) => c.from === OTHER).length, 2);
  // The first account's call is still waiting under its own name.
  assert.equal(pendingSend(KEY)?.hash, EARLIER);
  assert.equal(pendingSend(sendKey(ACTION, OTHER)), null);
});

test("a refusal before anything went out leaves nothing remembered", async () => {
  const { wallet } = fakeWallet({
    send: () => {
      throw new WalletStepError("failed", 0, { code: 4001 });
    },
  });
  const error = await caught(sendStep(wallet, ACTION, back()));
  assert.equal(error.reason, "failed");
  assert.equal(pendingSend(KEY), null);
});

test("a sender that signs the whole step at once writes the memory the moment it is signed, as the last call", async () => {
  let duringSend = null;
  const { wallet } = fakeWallet({
    atomic: true,
    send: (_calls, _chainId, options) => {
      options.onSent({ hash: FRESH, from: BACKER, nonce: null });
      // The tab may close here: what was signed is already kept.
      duringSend = pendingSend(KEY);
      return { txHash: FRESH, status: "confirmed" };
    },
  });
  await sendStep(wallet, ACTION, back());
  assert.equal(duringSend.hash, FRESH);
  assert.equal(duringSend.index, 1);
  assert.equal(duringSend.total, 2);
  assert.equal(duringSend.detail, DOLLARS_25);
  assert.equal(
    JSON.parse(stored.get("creaton.money.pending") ?? "{}")[KEY],
    undefined,
  );
  // It landed, so nothing is left to look up.
  assert.equal(pendingSend(KEY), null);
});

test("a signed step that then fails in an unexpected way stays remembered, and a known refusal forgets it", async () => {
  const boom = new Error("the page lost its connection");
  const { wallet } = fakeWallet({
    atomic: true,
    send: (_calls, _chainId, options) => {
      options.onSent({ hash: FRESH, from: BACKER, nonce: null });
      throw boom;
    },
  });
  assert.equal(await caught(sendStep(wallet, ACTION, back())), boom);
  assert.equal(pendingSend(KEY)?.hash, FRESH);
  forgetPending(KEY);

  const refused = fakeWallet({
    atomic: true,
    send: (_calls, _chainId, options) => {
      options.onSent({ hash: FRESH, from: BACKER, nonce: null });
      throw new WalletStepError("reverted", 0, undefined, FRESH);
    },
  });
  const error = await caught(sendStep(refused.wallet, ACTION, back()));
  assert.equal(error.reason, "reverted");
  assert.equal(pendingSend(KEY), null);
});

test("'never seen' and 'replaced' are believed only from the network the call was sent on: elsewhere it stays waiting", async () => {
  const elsewhere = [
    1,
    () => {
      throw new Error("the wallet did not say its network");
    },
  ];
  for (const outcome of ["unknown", "replaced"])
    for (const on of elsewhere) {
      earlierJoin();
      // The wallet said yes to the switch (`ensureChain` resolved) and is not on the call's network after the lookup.
      const { wallet, seen } = fakeWallet({ outcome, on });
      let asked = 0;
      const error = await caught(
        sendStep(
          wallet,
          ACTION,
          back({
            confirm: async () => {
              asked += 1;
              return false;
            },
          }),
        ),
      );
      assert.equal(error.reason, "pending", outcome);
      assert.equal(error.hash, EARLIER);
      assert.equal(seen.sent.length, 0, outcome);
      assert.equal(asked, 0);
      // Not forgotten: the next press, on the right network, looks it up again.
      assert.equal(pendingSend(KEY)?.hash, EARLIER, outcome);
    }
});

test("a receipt is believed whatever the wallet says of its network afterwards", async () => {
  earlierJoin();
  const { wallet, seen } = fakeWallet({ outcome: "landed", on: 1 });
  const result = await sendStep(wallet, ACTION, back());
  assert.equal(result.txHash, EARLIER);
  assert.equal(seen.sent.length, 0);
});

test("only the call that was looked up is forgotten: a newer one another page remembered meanwhile is kept", async () => {
  earlierJoin();
  const newer = `0x${"6".repeat(64)}`;
  const { wallet, seen } = fakeWallet({
    outcome: () => {
      // Another page of this site found the earlier call landed, sent a new Back and remembered it, all during this lookup.
      earlierJoin({ hash: newer, at: 1_700_000_500, nonce: 5 });
      return "landed";
    },
  });
  const result = await sendStep(wallet, ACTION, back());
  assert.equal(result.txHash, EARLIER);
  assert.equal(seen.sent.length, 0);
  assert.equal(pendingSend(KEY)?.hash, newer);
});

test("the sender is told which account the calls were built for", async () => {
  const { wallet, seen } = fakeWallet();
  await sendStep(wallet, ACTION, back());
  assert.equal(seen.options[0].from, BACKER);
});

// From here the real browser-wallet sender, over a small pretend chain: what `sendStep` and `injectedWallet` do together
// is what a page does.
const hex = (n) => `0x${n.toString(16)}`;
const hashOf = (n) => `0x${String(n).padStart(64, "0")}`;
const FAST = { pollMs: 0, settleMs: 0 };
const noNetwork = () => null;

/**
 * A wallet's provider over `chain` (shared, so a second provider is the same wallet after a reload). `hooks.receipt` is
 * called on every look for a receipt and may return a promise that never settles (the page went away while waiting).
 */
function pretendChain() {
  return {
    network: "0x7a69",
    accounts: [BACKER],
    sent: [],
    mined: new Map(),
  };
}
function providerOver(chain, hooks = {}) {
  const asked = [];
  const p = {
    async request({ method, params }) {
      asked.push(method);
      if (method === "eth_requestAccounts" || method === "eth_accounts")
        return hooks.accounts ? hooks.accounts(asked) : chain.accounts;
      if (method === "eth_chainId") return chain.network;
      if (method === "wallet_switchEthereumChain") {
        hooks.onSwitch?.(params[0].chainId);
        return null;
      }
      if (method === "eth_getTransactionCount")
        return hex(
          params[1] === "pending" ? chain.sent.length : chain.mined.size,
        );
      if (method === "eth_sendTransaction") {
        const hash = hashOf(chain.sent.length + 1);
        chain.sent.push({ hash, ...params[0] });
        hooks.onSend?.(hash);
        return hash;
      }
      if (method === "eth_getTransactionReceipt") {
        const away = hooks.receipt?.(params[0]);
        if (away) return away;
        const status = chain.mined.get(params[0]);
        return status ? { status } : null;
      }
      if (method === "eth_getTransactionByHash") {
        const index = chain.sent.findIndex((tx) => tx.hash === params[0]);
        return index < 0 ? null : { nonce: hex(index) };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  return { p, asked };
}
const sends = (asked) => asked.filter((m) => m === "eth_sendTransaction");
const gone = () => new Promise(() => {});

test("a browser wallet's call is written down the moment it has a hash, at its own place, before the wait for it to land", async () => {
  const chain = pretendChain();
  const duringWait = [];
  const { p } = providerOver(chain, {
    receipt: (hash) => {
      if (chain.mined.has(hash)) return null;
      // The first look for this call's receipt: it is out and not landed. A reload here must find it.
      duringWait.push({
        page: pendingSend(KEY),
        storage: JSON.parse(stored.get(STORAGE_KEY) ?? "{}")[KEY],
      });
      chain.mined.set(hash, "0x1");
      return null;
    },
  });
  const result = await sendStep(
    injectedWallet(noNetwork, p, FAST),
    ACTION,
    back(),
  );
  assert.equal(result.txHash, hashOf(2));
  assert.deepEqual(
    duringWait.map(({ page }) => [page?.hash, page?.index, page?.total]),
    [
      [hashOf(1), 0, 2],
      [hashOf(2), 1, 2],
    ],
  );
  for (const { page, storage } of duringWait) {
    assert.deepEqual(storage, page);
    assert.equal(page.from, BACKER);
    assert.equal(page.chainId, 31337);
    assert.equal(page.detail, DOLLARS_25);
    // The account's count before sending: never above the call's own nonce.
    assert.equal(page.nonce, page.index);
  }
  // It landed: nothing is left to look up.
  assert.equal(pendingSend(KEY), null);
  assert.equal(stored.has(STORAGE_KEY), false);
});

for (const [name, build, total] of [
  ["approve then join", () => [approve, join], 2],
  ["one call that pays and joins", () => [join], 1],
])
  test(`a page reloaded while the wallet's call waits to land does not send it again (${name})`, async () => {
    const chain = pretendChain();
    // The page that sent it: every call before the last lands at once, the last never does while this page lives.
    const first = providerOver(chain, {
      onSend: (hash) => {
        if (chain.sent.length < total) chain.mined.set(hash, "0x1");
      },
      receipt: (hash) => (chain.mined.has(hash) ? null : gone()),
    });
    void sendStep(
      injectedWallet(noNetwork, first.p, FAST),
      ACTION,
      back({ build }),
    );
    // Let it get as far as waiting on the last call, then the page is gone (its promise is never heard from again).
    for (let turn = 0; turn < 50 && chain.sent.length < total; turn += 1)
      await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(chain.sent.length, total);

    // The page after a reload: a fresh sender over the same wallet and the same storage. The call is still waiting.
    const second = providerOver(chain);
    const again = await caught(
      sendStep(
        injectedWallet(noNetwork, second.p, FAST),
        ACTION,
        back({ build }),
      ),
    );
    assert.equal(again?.reason, "pending");
    assert.equal(again.hash, hashOf(total));
    assert.equal(sends(second.asked).length, 0);
    assert.equal(chain.sent.length, total);

    // It lands: the next press reports it, with what it was for, and still sends nothing.
    chain.mined.set(hashOf(total), "0x1");
    const third = providerOver(chain);
    const found = await sendStep(
      injectedWallet(noNetwork, third.p, FAST),
      ACTION,
      back({ build }),
    );
    assert.deepEqual(found, {
      txHash: hashOf(total),
      status: "confirmed",
      detail: DOLLARS_25,
    });
    assert.equal(sends(third.asked).length, 0);
    assert.equal(chain.sent.length, total);
  });

test("a page reloaded while the approval waits sends only the join once the approval landed", async () => {
  const chain = pretendChain();
  const first = providerOver(chain, { receipt: () => gone() });
  void sendStep(injectedWallet(noNetwork, first.p, FAST), ACTION, back());
  for (let turn = 0; turn < 50 && chain.sent.length < 1; turn += 1)
    await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(pendingSend(KEY)?.index, 0);

  chain.mined.set(hashOf(1), "0x1");
  const second = providerOver(chain, {
    onSend: (hash) => chain.mined.set(hash, "0x1"),
  });
  const result = await sendStep(
    injectedWallet(noNetwork, second.p, FAST),
    ACTION,
    back(),
  );
  assert.equal(result.txHash, hashOf(2));
  assert.deepEqual(
    chain.sent.map((tx) => tx.to),
    [DOLLAR, TREASURY],
  );
  assert.equal(pendingSend(KEY), null);
});

test("a wallet that shows another account by the time the calls go out sends nothing, and nothing is remembered", async () => {
  // The account is changed in the wallet after the step was named: at any later ask, or during the network prompt.
  const later = () => {
    const chain = pretendChain();
    return {
      chain,
      hooks: {
        accounts: (asked) =>
          asked.filter((m) => m === "eth_requestAccounts").length > 1
            ? [OTHER]
            : [BACKER],
      },
    };
  };
  const duringSwitch = () => {
    const chain = pretendChain();
    chain.network = "0x1";
    return {
      chain,
      hooks: {
        onSwitch: (to) => {
          chain.network = to;
          chain.accounts = [OTHER];
        },
      },
    };
  };
  for (const scene of [later, duringSwitch]) {
    const { chain, hooks } = scene();
    const { p, asked } = providerOver(chain, hooks);
    const error = await caught(
      sendStep(injectedWallet(noNetwork, p, FAST), ACTION, back()),
    );
    assert.ok(error instanceof WalletStepError, String(error));
    assert.equal(error.reason, "account-changed", scene.name);
    assert.equal(sends(asked).length, 0, scene.name);
    assert.equal(pendingSend(KEY), null);
    assert.equal(pendingSend(sendKey(ACTION, OTHER)), null);
    assert.equal(stored.has(STORAGE_KEY), false);
  }
});

test("a wallet that says yes to the switch and stays where it is never gets a waiting call forgotten or sent again", async () => {
  earlierJoin();
  const chain = pretendChain();
  chain.network = "0x1";
  // On the other network the call is unknown and the account has sent nothing: "never seen" by every lookup.
  const { p, asked } = providerOver(chain);
  const error = await caught(
    sendStep(injectedWallet(noNetwork, p, FAST), ACTION, back()),
  );
  assert.equal(error?.reason, "wrong-network");
  assert.equal(sends(asked).length, 0);
  assert.equal(pendingSend(KEY)?.hash, EARLIER);
});
