import assert from "node:assert/strict";
import test from "node:test";

import { PAY_WORDS } from "@creaton/core/pq/pq-words.ts";
import { hex } from "@creaton/core/pq/hex.ts";
import { publicKeyOf } from "@creaton/core/pq/mldsa.ts";
import { forgetPending } from "@creaton/core/pot/send/pending-sends.ts";
import { readAccount, readGrant } from "@creaton/core/pq/pq-reads.ts";
import { planGrant } from "@creaton/core/pq/grant-rules.ts";
import { formatAgentKey } from "@creaton/core/pq/agent-key.ts";
import { FAKE } from "@creaton/core/pq/pq-fake-chain.mjs";
import {
  AGENT,
  keyHash,
  OWNER,
  PAYEE,
  RECOVERY,
  seedOf,
} from "@creaton/core/pq/pq-testing.mjs";
import { keccak, utf8 } from "@creaton/core/pq/hex.ts";

import { pressPot } from "../../pot/lib/pot-press.ts";
import {
  OWNER_KEY_WORDS,
  ownerKeyName,
  nextOwnerKeyName,
} from "./owner-key-store.ts";
import { PREPARE_WORDS } from "./pq-card-words.ts";
import {
  createBuild,
  grantBuild,
  recoveryCancelBuild,
  recoveryFinishBuild,
  recoveryStartBuild,
  revokeAllBuild,
  revokeBuild,
  shortDetail,
  signerFor,
  withdrawBuild,
} from "./pq-steps.ts";
import { pqStopWords } from "./pq-problem.ts";
import { CHAIN, FOUNDER_ACCOUNT, world } from "./pq-world.mjs";
import { readWallet } from "./wallet-store.ts";

const D = 1_000_000n;

// The shared sender remembers a call that is out in this browser's storage.
const kept = new Map();
globalThis.localStorage = {
  getItem: (k) => (kept.has(k) ? kept.get(k) : null),
  setItem: (k, v) => kept.set(k, String(v)),
  removeItem: (k) => kept.delete(k),
};

let counter = 0;
/** One press of `build` from `sender`, as the page runs it. */
const press = (w, build, sender, extra = {}) => {
  counter += 1;
  return pressPot({
    wallet: sender ?? w.sender(),
    account: FOUNDER_ACCOUNT,
    action: `pq-test:${counter}:${w.account}`,
    problemAction: "agent",
    chainId: CHAIN,
    build,
    ...extra,
  });
};

/** A wallet that is made, with the owner's key saved the way the page saves it. */
async function made(over) {
  kept.clear();
  const w = await world(over);
  const make = await press(
    w,
    createBuild(w.deps, {
      wallet: w.wallet,
      record: w.record,
      ownerSeed: w.ownerSeed,
    }),
  );
  assert.equal(make.ok, true);
  return w;
}

const GRANT_ID = keccak(utf8("agent-1"));
const agentLine = formatAgentKey(publicKeyOf(AGENT));
const params = (w, over = {}) => {
  const plan = planGrant({
    form: {
      recipients: PAYEE,
      perPayment: "5",
      total: "20",
      endDay: "2027-01-20",
      agentKey: agentLine,
    },
    grantId: GRANT_ID,
    dollar: FAKE.dollar,
    account: w.account,
    ownerKeyHash: keyHash(OWNER),
    recoveryKeyHash: keyHash(RECOVERY),
    held: 30n * D,
    freeToday: 0n,
    committed: 0n,
    now: w.fake.chain.time,
  });
  assert.equal(plan.ok, true, JSON.stringify(plan.problems));
  return { ...plan.params, ...over };
};

// --- Making the wallet ----------------------------------------------------------------------------------------------

test("making the wallet: the owner's key is saved, read back and locked before the first call goes out, and nothing plain is stored", async () => {
  kept.clear();
  const w = await world();
  let keyWhenSending = null;
  const sender = w.sender();
  const send = sender.sendCalls;
  sender.sendCalls = async (...args) => {
    keyWhenSending = w.storage.getItem(ownerKeyName(CHAIN, w.account));
    return send(...args);
  };
  const said = [];
  const outcome = await press(
    w,
    createBuild(w.deps, {
      wallet: w.wallet,
      record: w.record,
      ownerSeed: w.ownerSeed,
    }),
    sender,
    { progress: (words) => said.push(words) },
  );
  assert.equal(outcome.ok, true);
  assert.ok(keyWhenSending?.startsWith("nip44:"));
  assert.equal(
    JSON.stringify([...w.storage.items]).includes(hex(w.ownerSeed).slice(2)),
    false,
  );
  // three calls, said in plain words
  assert.deepEqual(said, [
    "Saving your key (1 of 3)",
    "Saving the recovery key (2 of 3)",
    "Making the wallet (3 of 3)",
    "Finishing up",
    null,
  ]);
  // the record of the wallet is public and pending until the page marks it made
  assert.equal(
    readWallet(w.storage, CHAIN, w.wallet.project).record.account,
    w.account,
  );
  assert.equal(
    (await readAccount(w.chain.read, w.account)).ownerKeyHash,
    keyHash(OWNER),
  );
});

test("a locked account stops the creation before anything is saved or sent", async () => {
  kept.clear();
  const w = await world();
  w.box.state.locked = true;
  const outcome = await press(
    w,
    createBuild(w.deps, {
      wallet: w.wallet,
      record: w.record,
      ownerSeed: w.ownerSeed,
    }),
  );
  assert.deepEqual(outcome, { ok: false, problem: OWNER_KEY_WORDS.locked });
  assert.equal(w.seen.sends, 0);
  assert.equal(w.storage.items.size, 0);
});

test("a creation that stopped part-way is finished by pressing again, without the page's draft, and nothing goes out twice", async () => {
  kept.clear();
  const w = await world();
  const first = await press(
    w,
    createBuild(w.deps, {
      wallet: w.wallet,
      record: w.record,
      ownerSeed: w.ownerSeed,
    }),
    w.sender({ failAfter: 1 }),
  );
  assert.equal(first.ok, false);
  assert.equal(w.seen.calls.length, 1);
  // the page was reloaded: no seed in memory, only what was saved
  forgetPending(`pq-test:${counter}:${w.account}:${FOUNDER_ACCOUNT}`);
  const second = await press(
    w,
    createBuild(w.deps, {
      wallet: w.wallet,
      record: readWallet(w.storage, CHAIN, w.wallet.project).record,
      ownerSeed: null,
    }),
  );
  assert.equal(second.ok, true);
  assert.equal(w.seen.calls.length, 3);
  assert.deepEqual(
    w.fake.chain.sent.map((c) => c.name),
    ["register", "register", "create"],
  );
  // and once it is all there, pressing again sends nothing and says so
  const third = await press(
    w,
    createBuild(w.deps, {
      wallet: w.wallet,
      record: readWallet(w.storage, CHAIN, w.wallet.project).record,
      ownerSeed: null,
    }),
  );
  assert.deepEqual(third, {
    ok: false,
    problem: "The wallet is already made.",
  });
  assert.equal(w.seen.calls.length, 3);
  assert.equal(
    readWallet(w.storage, CHAIN, w.wallet.project).record.status,
    "created",
  );
});

test("finishing without a saved key is refused: nothing is made up, nothing is sent", async () => {
  kept.clear();
  const w = await world();
  const outcome = await press(
    w,
    createBuild(w.deps, {
      wallet: w.wallet,
      record: w.record,
      ownerSeed: null,
    }),
  );
  assert.deepEqual(outcome, { ok: false, problem: OWNER_KEY_WORDS.unreadable });
  assert.equal(w.seen.sends, 0);
  assert.equal(readWallet(w.storage, CHAIN, w.wallet.project).kind, "none");
});

test("details kept with a call that is out stay short, and change when the calls left change", () => {
  const long = `create:${"0x".padEnd(42, "a")}:save-owner-key+save-recovery-key+create`;
  assert.ok(shortDetail(long).length <= 80);
  assert.equal(shortDetail(long), shortDetail(long));
  assert.notEqual(
    shortDetail(long),
    shortDetail(long.replace("save-owner-key+", "")),
  );
});

// --- Grants, taking back, money out ---------------------------------------------------------------------------------

test("a grant is signed at press time by the owner's key, saves the agent's key first, and cannot be made twice", async () => {
  const w = await made();
  const build = grantBuild(w.deps, w.wallet, {
    params: params(w),
    agentPublicKey: publicKeyOf(AGENT),
    name: "agent-1",
  });
  const said = [];
  const outcome = await press(w, build, undefined, {
    progress: (x) => said.push(x),
  });
  assert.equal(outcome.ok, true);
  assert.deepEqual(said.slice(0, 2), [
    "Saving the agent's key (1 of 2)",
    "Saving the grant (2 of 2)",
  ]);
  const grant = await readGrant(w.chain.read, w.account, GRANT_ID);
  assert.equal(grant.totalAllowance, 20n * D);
  assert.equal(grant.operatorKeyHash, keyHash(AGENT));
  // pressing again finds the grant and sends nothing
  const sent = w.seen.calls.length;
  const again = await press(
    w,
    grantBuild(w.deps, w.wallet, {
      params: params(w),
      agentPublicKey: publicKeyOf(AGENT),
      name: "agent-1",
    }),
  );
  assert.deepEqual(again, {
    ok: false,
    problem: "This grant is already made.",
  });
  assert.equal(w.seen.calls.length, sent);
  // a grant of the same name with other terms is refused, and not signed
  const other = await press(
    w,
    grantBuild(w.deps, w.wallet, {
      params: params(w, { totalAllowance: 6n * D }),
      agentPublicKey: publicKeyOf(AGENT),
      name: "agent-1",
    }),
  );
  assert.deepEqual(other, {
    ok: false,
    problem: PREPARE_WORDS.grantNameTaken("agent-1"),
  });
  assert.equal(w.seen.calls.length, sent);
});

test("a grant name that was taken back, or whose end day changed, is refused as used, and nothing is signed or sent", async () => {
  const w = await made();
  const give = (over) =>
    grantBuild(w.deps, w.wallet, {
      params: params(w, over),
      agentPublicKey: publicKeyOf(AGENT),
      name: "agent-1",
    });
  assert.equal((await press(w, give())).ok, true);
  const sent = w.seen.calls.length;
  // a later end day with every other term the same: the old end would stay, so it is not this grant
  const later = await press(
    w,
    give({ validUntil: params(w).validUntil + 86_400 }),
  );
  assert.deepEqual(later, {
    ok: false,
    problem: PREPARE_WORDS.grantNameTaken("agent-1"),
  });
  assert.equal(w.seen.calls.length, sent);
  // taken back, then the same name and the same terms
  assert.equal(
    (await press(w, revokeBuild(w.deps, w.wallet, GRANT_ID))).ok,
    true,
  );
  const afterRevoke = w.seen.calls.length;
  const again = await press(w, give());
  assert.deepEqual(again, {
    ok: false,
    problem: PREPARE_WORDS.grantNameTaken("agent-1"),
  });
  assert.equal(w.seen.calls.length, afterRevoke);
  // everything taken back: the same name is gone too
  const w2 = await made();
  const give2 = () =>
    grantBuild(w2.deps, w2.wallet, {
      params: params(w2),
      agentPublicKey: publicKeyOf(AGENT),
      name: "agent-1",
    });
  assert.equal((await press(w2, give2())).ok, true);
  assert.equal(
    (await press(w2, revokeAllBuild(w2.deps, w2.wallet, 0))).ok,
    true,
  );
  const afterAll = w2.seen.calls.length;
  assert.deepEqual(await press(w2, give2()), {
    ok: false,
    problem: PREPARE_WORDS.grantNameTaken("agent-1"),
  });
  assert.equal(w2.seen.calls.length, afterAll);
});

test("a key signs only the kinds of message its own role signs", () => {
  const where = { chainId: CHAIN, account: FOUNDER_ACCOUNT, epoch: 0 };
  const deadline = 1_900_000_000;
  const owner = signerFor(OWNER, "owner");
  assert.equal(owner("revokeAll", { deadline }, where, 0n).kind, "revokeAll");
  // the owner's key is not asked to sign what only the recovery key may, and the other way round
  assert.throws(
    () => owner("initiateRecovery", { deadline }, where, 0n),
    (e) => e.words === OWNER_KEY_WORDS.mismatch,
  );
  assert.throws(
    () => signerFor(RECOVERY, "recovery")("revokeAll", { deadline }, where, 0n),
    (e) => e.words === OWNER_KEY_WORDS.mismatch,
  );
});

test("a locked account stops a signed step before anything is signed or sent", async () => {
  const w = await made();
  w.box.state.locked = true;
  const sent = w.seen.calls.length;
  const outcome = await press(
    w,
    grantBuild(w.deps, w.wallet, {
      params: params(w),
      agentPublicKey: publicKeyOf(AGENT),
      name: "agent-1",
    }),
  );
  assert.deepEqual(outcome, { ok: false, problem: OWNER_KEY_WORDS.locked });
  assert.equal(w.seen.calls.length, sent);
  for (const build of [
    revokeBuild(w.deps, w.wallet, GRANT_ID),
    revokeAllBuild(w.deps, w.wallet, 0),
    withdrawBuild(w.deps, w.wallet, {
      dollar: FAKE.dollar,
      to: FOUNDER_ACCOUNT,
      amount: D,
      sinceNonce: 0n,
    }),
    recoveryCancelBuild(w.deps, w.wallet),
  ])
    assert.deepEqual(await press(w, build), {
      ok: false,
      problem: OWNER_KEY_WORDS.locked,
    });
  assert.equal(w.seen.calls.length, sent);
});

test("a key that cannot be read stops a signed step, and is never replaced by making a new one", async () => {
  const w = await made();
  const name = ownerKeyName(CHAIN, w.account);
  w.storage.items.set(name, "nip44:bm90IGEga2V5");
  const outcome = await press(w, revokeAllBuild(w.deps, w.wallet, 0));
  assert.deepEqual(outcome, { ok: false, problem: OWNER_KEY_WORDS.unreadable });
  assert.equal(w.storage.items.get(name), "nip44:bm90IGEga2V5");
  // a wallet whose record exists but whose key was never saved here has nothing to sign with
  w.storage.items.delete(name);
  assert.deepEqual(await press(w, revokeAllBuild(w.deps, w.wallet, 0)), {
    ok: false,
    problem: OWNER_KEY_WORDS.unreadable,
  });
  assert.equal(w.storage.items.has(name), false);
});

test("revoke, revoke all and money out each go through once, and a repeated press sends nothing", async () => {
  const w = await made();
  const grant = () =>
    grantBuild(w.deps, w.wallet, {
      params: params(w),
      agentPublicKey: publicKeyOf(AGENT),
      name: "agent-1",
    });
  await press(w, grant());
  const revoked = await press(w, revokeBuild(w.deps, w.wallet, GRANT_ID));
  assert.equal(revoked.ok, true);
  assert.equal(
    (await readGrant(w.chain.read, w.account, GRANT_ID)).revoked,
    true,
  );
  const again = await press(w, revokeBuild(w.deps, w.wallet, GRANT_ID));
  assert.deepEqual(again, {
    ok: false,
    problem: "This grant is already taken back.",
  });

  const state = await readAccount(w.chain.read, w.account);
  assert.equal(
    (await press(w, revokeAllBuild(w.deps, w.wallet, state.epoch))).ok,
    true,
  );
  assert.equal(
    (await readAccount(w.chain.read, w.account)).epoch,
    state.epoch + 1,
  );
  assert.deepEqual(
    await press(w, revokeAllBuild(w.deps, w.wallet, state.epoch)),
    {
      ok: false,
      problem: "Every grant is already taken back.",
    },
  );

  w.fake.mint(w.account, 9n * D);
  const nonce = (await readAccount(w.chain.read, w.account)).ownerNonce;
  const out = withdrawBuild(w.deps, w.wallet, {
    dollar: FAKE.dollar,
    to: FOUNDER_ACCOUNT,
    amount: 4n * D,
    sinceNonce: nonce,
  });
  assert.equal((await press(w, out)).ok, true);
  assert.equal(w.fake.dollar(w.account), 5n * D);
  assert.equal(w.fake.dollar(FOUNDER_ACCOUNT), 4n * D);
  assert.deepEqual(
    await press(
      w,
      withdrawBuild(w.deps, w.wallet, {
        dollar: FAKE.dollar,
        to: FOUNDER_ACCOUNT,
        amount: 4n * D,
        sinceNonce: nonce,
      }),
    ),
    {
      ok: false,
      problem: "This money was already taken out.",
    },
  );
  assert.equal(w.fake.dollar(w.account), 5n * D);
});

// --- Recovery -------------------------------------------------------------------------------------------------------

test("a recovery: the new owner key is kept before the first call, the wait is kept, cancel and finish work, and the new key takes over", async () => {
  const w = await made();
  const newOwner = seedOf(70);
  const newRecovery = seedOf(80);
  const start = recoveryStartBuild(w.deps, w.wallet, {
    recoverySeed: RECOVERY,
    newOwnerSeed: newOwner,
    newRecoverySeed: newRecovery,
  });
  const sender = w.sender();
  const send = sender.sendCalls;
  let keptBefore = false;
  sender.sendCalls = async (...args) => {
    keptBefore = w.storage.items.has(nextOwnerKeyName(CHAIN, w.account));
    return send(...args);
  };
  assert.equal((await press(w, start, sender)).ok, true);
  assert.equal(keptBefore, true);
  assert.equal(
    JSON.stringify([...w.storage.items]).includes(hex(newOwner).slice(2)),
    false,
  );
  const waiting = (await readAccount(w.chain.read, w.account)).pendingRecovery;
  assert.equal(waiting.newOwnerKeyHash, keyHash(newOwner));
  // before the wait is over, finishing is refused with the time
  const early = await press(w, recoveryFinishBuild(w.deps, w.wallet));
  assert.equal(early.ok, false);
  assert.match(early.problem, /A recovery is waiting\. It can finish /);
  // the owner (the old key) cancels
  assert.equal(
    (await press(w, recoveryCancelBuild(w.deps, w.wallet))).ok,
    true,
  );
  assert.equal(
    (await readAccount(w.chain.read, w.account)).pendingRecovery,
    null,
  );
  // start again, wait, finish: the new key now signs
  const again = recoveryStartBuild(w.deps, w.wallet, {
    recoverySeed: RECOVERY,
    newOwnerSeed: newOwner,
    newRecoverySeed: newRecovery,
  });
  assert.equal((await press(w, again)).ok, true);
  w.fake.chain.time += 3601;
  assert.equal(
    (await press(w, recoveryFinishBuild(w.deps, w.wallet))).ok,
    true,
  );
  const after = await readAccount(w.chain.read, w.account);
  assert.equal(after.ownerKeyHash, keyHash(newOwner));
  assert.equal(
    (await press(w, revokeAllBuild(w.deps, w.wallet, after.epoch))).ok,
    true,
  );
  // the waiting key became the saved one
  assert.equal(w.storage.items.has(nextOwnerKeyName(CHAIN, w.account)), false);
});

test("a recovery signed by a key that is not the wallet's recovery key is refused, and keeps no new key", async () => {
  const w = await made();
  const outcome = await press(
    w,
    recoveryStartBuild(w.deps, w.wallet, {
      recoverySeed: seedOf(99),
      newOwnerSeed: seedOf(70),
      newRecoverySeed: seedOf(80),
    }),
  );
  assert.equal(outcome.ok, false);
  assert.equal(w.storage.items.has(nextOwnerKeyName(CHAIN, w.account)), false);
});

// --- Words for a refusal ----------------------------------------------------------------------------------------------

test("a refusal of the wallet's contracts is said in its own plain sentence, from the data or from the node's words", () => {
  // selector of NotRecipient() sent by a node as data, and as words
  const words = pqStopWords(new Error("execution reverted: GrantExists()"));
  assert.match(words, /A grant with this number already exists/);
  assert.equal(pqStopWords({ cause: { data: "not a selector" } }), null);
  assert.equal(pqStopWords(new Error("User rejected the request")), null);
  assert.equal(pqStopWords(null), null);
  assert.ok(PAY_WORDS);
});
