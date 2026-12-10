// The founder's wallet steps as plans, run against a small model of the contracts (pq-fake-chain.mjs): each planner sends
// only what is still missing, a step that is done sends nothing, running a plan twice after its first call landed sends
// only the rest, and a signed call is the message the planner asked for, from the key the account expects, and verifies.
// Run with: node --experimental-strip-types --test src/pq/steps.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

import { authorize, checkAuthorization } from "./authorization.ts";
import { hex } from "./hex.ts";
import { publicKeyOf } from "./mldsa.ts";
import { FAKE, fakePqChain } from "./pq-fake-chain.mjs";
import { predictAddress, readAccount, readGrant } from "./pq-reads.ts";
import {
  GRANT_ID,
  keyHash,
  OWNER,
  PAYEE,
  PAYEE2,
  publicKeyHex,
  RECOVERY,
  seedOf,
  STRANGER,
  AGENT,
} from "./pq-testing.mjs";
import {
  GRANT_NAME_USED_WORDS,
  NOTHING_HELD_WORDS,
  overHeldWords,
  refusalWordsFor,
} from "./pq-words.ts";
import { ROLE_OF_KIND } from "./protocol.ts";
import {
  DEFAULT_VALID_FOR,
  planCreate,
  planFinalize,
  judgeGrantName,
  planGrantStep,
  planRecoveryCancel,
  planRecoveryStart,
  planRegisterAgent,
  planRevoke,
  planRevokeAll,
  planWithdraw,
  StepRefused,
} from "./steps.ts";

const D = 1_000_000n;
const SALT = `0x${"5a".repeat(32)}`;
const DELAY = 3600;
const FOUNDER = "0x90f79bf6eb2c4f870365e785982e1f101e93b906";
const NEW_OWNER = seedOf(220);
const NEW_RECOVERY = seedOf(230);

/** A chain, its sender, and a signer that holds the three seeds. */
async function world() {
  const fake = fakePqChain();
  const chain = { read: fake.read, readCode: fake.readCode };
  const account = await predictAddress(fake.read, FAKE.factory, {
    ownerKeyHash: keyHash(OWNER),
    recoveryKeyHash: keyHash(RECOVERY),
    recoveryDelay: DELAY,
    salt: SALT,
  });
  const seeds = { owner: OWNER, recovery: RECOVERY, operator: AGENT };
  const signed = [];
  const signer = (kind, values, where, nonce) => {
    const auth = authorize(
      seeds[ROLE_OF_KIND[kind]],
      where,
      kind,
      nonce,
      values,
    );
    signed.push(auth);
    return auth;
  };
  const sendAll = async (plan) => {
    for (const call of plan.calls) await fake.send(call);
  };
  const create = () =>
    planCreate({
      chain,
      factory: FAKE.factory,
      registry: FAKE.registry,
      account,
      ownerPublicKey: publicKeyOf(OWNER),
      recoveryPublicKey: publicKeyOf(RECOVERY),
      recoveryDelay: DELAY,
      salt: SALT,
    });
  const step = (over = {}) => ({
    chain,
    chainId: fake.chain.chainId,
    account,
    signer,
    now: fake.chain.time,
    ...over,
  });
  return { fake, chain, account, signer, signed, sendAll, create, step, seeds };
}

const GRANT = (over = {}) => ({
  grantId: GRANT_ID,
  operatorKeyHash: keyHash(AGENT),
  token: FAKE.dollar,
  recipients: [PAYEE, PAYEE2],
  maxPerPayment: 5n * D,
  totalAllowance: 20n * D,
  validAfter: 1_800_000_000,
  validUntil: 1_800_000_000 + 7 * 86_400,
  ...over,
});

// --- making the wallet -----------------------------------------------------------------------------------------

test("making the wallet saves the owner key, the recovery key, then creates it", async () => {
  const w = await world();
  const plan = await w.create();
  assert.equal(plan.calls.length, 3);
  assert.deepEqual(
    plan.calls.map((c) => c.to),
    [FAKE.registry, FAKE.registry, FAKE.factory],
  );
  await w.sendAll(plan);
  assert.equal(
    (await readAccount(w.fake.read, w.account)).ownerKeyHash,
    keyHash(OWNER),
  );
  assert.equal(await plan.confirm(w.chain), true);
});

test("pressing again after everything landed sends nothing", async () => {
  const w = await world();
  await w.sendAll(await w.create());
  const again = await w.create();
  assert.deepEqual(again.calls, []);
  assert.match(again.words, /already made/);
  assert.equal(again.signed, null);
});

test("pressing again after the first call landed sends only the rest, and never a key twice", async () => {
  const w = await world();
  const first = await w.create();
  await w.fake.send(first.calls[0]); // the owner key landed; the rest did not
  const second = await w.create();
  assert.equal(second.calls.length, 2);
  // the owner key is not sent again: the calls left are the recovery key and the creation
  assert.deepEqual(
    second.calls.map((c) => c.to),
    [FAKE.registry, FAKE.factory],
  );
  assert.notDeepEqual(second.calls[0].data, first.calls[0].data);
  assert.notEqual(second.detail, first.detail);
  // the same state names the same step, whatever is signed (here nothing is)
  assert.equal((await w.create()).detail, second.detail);
  await w.sendAll(second);
  assert.equal((await w.create()).calls.length, 0);
  // sending the owner key twice is what a plan that did not look would do: the fake chain does not mind, so count
  assert.equal(
    w.fake.chain.sent.filter((s) => s.name === "register").length,
    2,
  );
});

test("a wallet address that is not the one the factory gives is refused before anything is sent", async () => {
  const w = await world();
  await assert.rejects(
    planCreate({
      chain: w.chain,
      factory: FAKE.factory,
      registry: FAKE.registry,
      account: "0x1111111111111111111111111111111111111111",
      ownerPublicKey: publicKeyOf(OWNER),
      recoveryPublicKey: publicKeyOf(RECOVERY),
      recoveryDelay: DELAY,
      salt: SALT,
    }),
    StepRefused,
  );
  await assert.rejects(
    planCreate({
      chain: w.chain,
      factory: FAKE.factory,
      registry: FAKE.registry,
      account: w.account,
      ownerPublicKey: publicKeyOf(OWNER).slice(1),
      recoveryPublicKey: publicKeyOf(RECOVERY),
      recoveryDelay: DELAY,
      salt: SALT,
    }),
    (e) =>
      e instanceof StepRefused && e.words === refusalWordsFor("BadKeyLength"),
  );
});

test("a read that fails stops a plan: it is never read as 'nothing to do'", async () => {
  const w = await world();
  const boom = new Error("node unreachable");
  await assert.rejects(
    planCreate({
      chain: {
        read: async () => {
          throw boom;
        },
        readCode: w.chain.readCode,
      },
      factory: FAKE.factory,
      registry: FAKE.registry,
      account: w.account,
      ownerPublicKey: publicKeyOf(OWNER),
      recoveryPublicKey: publicKeyOf(RECOVERY),
      recoveryDelay: DELAY,
      salt: SALT,
    }),
    (e) => e === boom,
  );
  await assert.rejects(
    planCreate({
      chain: {
        read: w.chain.read,
        readCode: async () => {
          throw boom;
        },
      },
      factory: FAKE.factory,
      registry: FAKE.registry,
      account: w.account,
      ownerPublicKey: publicKeyOf(OWNER),
      recoveryPublicKey: publicKeyOf(RECOVERY),
      recoveryDelay: DELAY,
      salt: SALT,
    }),
    (e) => e === boom,
  );
});

// --- the agent's key and the grant --------------------------------------------------------------------------------

test("an agent's key is saved once", async () => {
  const w = await world();
  await w.sendAll(await w.create());
  const input = {
    chain: w.chain,
    registry: FAKE.registry,
    agentPublicKey: publicKeyHex(AGENT),
  };
  const plan = await planRegisterAgent(input);
  assert.equal(plan.calls.length, 1);
  await w.sendAll(plan);
  assert.equal(await plan.confirm(w.chain), true);
  const again = await planRegisterAgent(input);
  assert.deepEqual(again.calls, []);
});

test("a grant saves the agent's key first, then the owner's signed grant, which verifies", async () => {
  const w = await world();
  await w.sendAll(await w.create());
  const plan = await planGrantStep({
    ...w.step(),
    grant: GRANT(),
    agentPublicKey: publicKeyOf(AGENT),
  });
  assert.deepEqual(
    plan.calls.map((c) => c.to),
    [FAKE.registry, w.account],
  );
  assert.equal(plan.signed.kind, "grant");
  assert.deepEqual(checkAuthorization(plan.signed), { ok: true });
  assert.equal(plan.signed.keyHash, keyHash(OWNER));
  assert.equal(plan.signed.nonce, "0");
  // the deadline is ten minutes on
  assert.equal(
    plan.signed.values.deadline,
    w.fake.chain.time + DEFAULT_VALID_FOR,
  );
  await w.sendAll(plan);
  const g = (await import("./pq-reads.ts")).readGrant;
  assert.equal((await g(w.fake.read, w.account, GRANT_ID)).remaining, 20n * D);
  assert.equal(await plan.confirm(w.chain), true);
});

test("a grant that already exists is not made twice, and one that failed half-way is finished", async () => {
  const w = await world();
  await w.sendAll(await w.create());
  const make = () =>
    planGrantStep({
      ...w.step(),
      grant: GRANT(),
      agentPublicKey: publicKeyOf(AGENT),
    });
  const first = await make();
  await w.fake.send(first.calls[0]); // only the key landed
  const second = await make();
  assert.deepEqual(
    second.calls.map((c) => c.to),
    [w.account],
  );
  assert.notEqual(second.detail, first.detail);
  await w.sendAll(second);
  const third = await make();
  assert.deepEqual(third.calls, []);
  assert.match(third.words, /already made/);
  // no second signature was asked for once it was made
  assert.equal(w.signed.length, 2);
});

test("a signer that signs something else, or with another key, is refused before a call is built", async () => {
  const w = await world();
  await w.sendAll(await w.create());
  const input = { grant: GRANT(), agentPublicKey: publicKeyOf(AGENT) };
  // the stranger's key is not the owner's
  const wrongKey = (kind, values, where, nonce) =>
    authorize(STRANGER, where, kind, nonce, values);
  await assert.rejects(
    planGrantStep({ ...w.step({ signer: wrongKey }), ...input }),
    (e) => e instanceof StepRefused && e.words === refusalWordsFor("WrongKey"),
  );
  // the owner signs a bigger grant than was asked
  const bigger = (kind, values, where, nonce) =>
    authorize(OWNER, where, kind, nonce, {
      ...values,
      totalAllowance: 99n * D,
    });
  await assert.rejects(
    planGrantStep({ ...w.step({ signer: bigger }), ...input }),
    (e) =>
      e instanceof StepRefused && e.words === refusalWordsFor("BadSignature"),
  );
  // the owner signs at another nonce
  const stale = (kind, values, where) =>
    authorize(OWNER, where, kind, 5n, values);
  await assert.rejects(
    planGrantStep({ ...w.step({ signer: stale }), ...input }),
    StepRefused,
  );
  // a signature that does not verify
  const forged = (kind, values, where, nonce) => ({
    ...authorize(OWNER, where, kind, nonce, values),
    signature: hex(new Uint8Array(3309)),
  });
  await assert.rejects(
    planGrantStep({ ...w.step({ signer: forged }), ...input }),
    StepRefused,
  );
  // a grant for another agent key than the key given
  await assert.rejects(
    planGrantStep({
      ...w.step(),
      grant: GRANT({ operatorKeyHash: keyHash(STRANGER) }),
      agentPublicKey: publicKeyOf(AGENT),
    }),
    StepRefused,
  );
  assert.equal(w.fake.chain.sent.filter((s) => s.name === "grant").length, 0);
});

// --- taking back ----------------------------------------------------------------------------------------------------

async function withGrant() {
  const w = await world();
  await w.sendAll(await w.create());
  await w.sendAll(
    await planGrantStep({
      ...w.step(),
      grant: GRANT(),
      agentPublicKey: publicKeyOf(AGENT),
    }),
  );
  return w;
}

test("a grant name that was taken back, ended or has other terms is refused, never reported as made", async () => {
  const make = (w, over = {}, now) =>
    planGrantStep({
      ...w.step(now === undefined ? {} : { now }),
      grant: GRANT(over),
      agentPublicKey: publicKeyOf(AGENT),
    });
  // taken back, then the same name with the same terms
  const back = await withGrant();
  await back.sendAll(await planRevoke({ ...back.step(), grantId: GRANT_ID }));
  await assert.rejects(make(back), (e) => {
    assert.ok(e instanceof StepRefused);
    assert.equal(e.words, GRANT_NAME_USED_WORDS);
    return true;
  });
  // everything taken back (the grant is from an earlier epoch)
  const all = await withGrant();
  await all.sendAll(await planRevokeAll({ ...all.step(), fromEpoch: 0 }));
  await assert.rejects(make(all), (e) => e.words === GRANT_NAME_USED_WORDS);
  // the same terms but a later end day: the old end would stay, so it is not this grant
  const later = await withGrant();
  await assert.rejects(
    make(later, { validUntil: GRANT().validUntil + 86_400 }),
    (e) => e.words === GRANT_NAME_USED_WORDS,
  );
  // the same terms once the grant has ended
  await assert.rejects(
    make(later, {}, GRANT().validUntil + 1),
    (e) => e.words === GRANT_NAME_USED_WORDS,
  );
  // the grant that is there, in force, with these terms is the step already made
  const same = await make(later);
  assert.deepEqual(same.calls, []);
  assert.match(same.words, /already made/);
  // and nothing was signed for any refused press (the grant, then the take-back)
  assert.equal(back.signed.length, 2);
});

test("a grant name is judged by its terms, its state and its money", async () => {
  const w = await withGrant();
  const live = await readGrant(w.fake.read, w.account, GRANT_ID);
  const now = w.fake.chain.time;
  assert.equal(judgeGrantName(live, GRANT(), 0, now), "made");
  assert.equal(
    judgeGrantName({ ...live, revoked: true }, GRANT(), 0, now),
    "used",
  );
  assert.equal(judgeGrantName(live, GRANT(), 1, now), "used");
  assert.equal(judgeGrantName(live, GRANT(), 0, live.validUntil + 1), "used");
  assert.equal(
    judgeGrantName({ ...live, remaining: 0n }, GRANT(), 0, now),
    "used",
  );
  for (const other of [
    { maxPerPayment: 4n * D },
    { totalAllowance: 21n * D },
    { validAfter: GRANT().validAfter + 1 },
    { validUntil: GRANT().validUntil + 1 },
    { recipients: [PAYEE] },
    { token: `0x${"ab".repeat(20)}` },
    { operatorKeyHash: keyHash(OWNER) },
  ])
    assert.equal(
      judgeGrantName(live, GRANT(other), 0, now),
      "used",
      Object.keys(other).join(),
    );
});

test("taking a grant back signs once, and a second press sends nothing", async () => {
  const w = await withGrant();
  const plan = await planRevoke({ ...w.step(), grantId: GRANT_ID });
  assert.equal(plan.calls.length, 1);
  assert.deepEqual(checkAuthorization(plan.signed), { ok: true });
  await w.sendAll(plan);
  assert.equal(await plan.confirm(w.chain), true);
  const again = await planRevoke({ ...w.step(), grantId: GRANT_ID });
  assert.deepEqual(again.calls, []);
  assert.match(again.words, /already taken back/);
  await assert.rejects(
    planRevoke({ ...w.step(), grantId: `0x${"77".repeat(32)}` }),
    (e) => e instanceof StepRefused,
  );
});

test("taking every grant back is done once, however often it is pressed", async () => {
  const w = await withGrant();
  const plan = await planRevokeAll({ ...w.step(), fromEpoch: 0 });
  assert.equal(plan.calls.length, 1);
  await w.sendAll(plan);
  assert.equal(await plan.confirm(w.chain), true);
  // a grant made since is not taken back by an old press
  const again = await planRevokeAll({ ...w.step(), fromEpoch: 0 });
  assert.deepEqual(again.calls, []);
  assert.equal((await readAccount(w.fake.read, w.account)).epoch, 1);
});

// --- money out ------------------------------------------------------------------------------------------------------

test("taking money out goes to the founder's account, once per press", async () => {
  const w = await withGrant();
  w.fake.mint(w.account, 30n * D);
  const sinceNonce = (await readAccount(w.fake.read, w.account)).ownerNonce;
  const input = {
    ...w.step(),
    dollar: FAKE.dollar,
    to: FOUNDER,
    amount: 12n * D,
    sinceNonce,
  };
  const plan = await planWithdraw(input);
  assert.equal(plan.calls.length, 1);
  assert.deepEqual(checkAuthorization(plan.signed), { ok: true });
  await w.sendAll(plan);
  assert.equal(w.fake.dollar(FOUNDER), 12n * D);
  assert.equal(w.fake.dollar(w.account), 18n * D);
  assert.equal(await plan.confirm(w.chain), true);
  // the same press again, after it landed, takes nothing more
  const again = await planWithdraw(input);
  assert.deepEqual(again.calls, []);
  assert.equal(w.fake.dollar(FOUNDER), 12n * D);
});

test("taking out more than the wallet holds, or from an empty wallet, or to itself, is refused with words", async () => {
  const w = await withGrant();
  const sinceNonce = (await readAccount(w.fake.read, w.account)).ownerNonce;
  const base = { ...w.step(), dollar: FAKE.dollar, to: FOUNDER, sinceNonce };
  await assert.rejects(
    planWithdraw({ ...base, amount: 1n * D }),
    (e) => e.words === NOTHING_HELD_WORDS,
  );
  w.fake.mint(w.account, 5n * D);
  await assert.rejects(
    planWithdraw({ ...base, amount: 5n * D + 1n }),
    (e) => e.words === overHeldWords(5n * D),
  );
  await assert.rejects(planWithdraw({ ...base, amount: 0n }), StepRefused);
  await assert.rejects(
    planWithdraw({ ...base, amount: 1n * D, to: w.account }),
    StepRefused,
  );
});

// --- recovery -------------------------------------------------------------------------------------------------------

test("a recovery saves the new keys, then starts, signed by the recovery key", async () => {
  const w = await withGrant();
  const input = {
    ...w.step(),
    newOwnerPublicKey: publicKeyOf(NEW_OWNER),
    newRecoveryPublicKey: publicKeyOf(NEW_RECOVERY),
  };
  const plan = await planRecoveryStart(input);
  assert.deepEqual(
    plan.calls.map((c) => c.to),
    [FAKE.registry, FAKE.registry, w.account],
  );
  assert.equal(plan.signed.keyHash, keyHash(RECOVERY));
  assert.deepEqual(checkAuthorization(plan.signed), { ok: true });
  await w.sendAll(plan);
  assert.equal(await plan.confirm(w.chain), true);
  // pressing again: already started
  const again = await planRecoveryStart(input);
  assert.deepEqual(again.calls, []);
  assert.match(again.words, /already started/);
  // other keys while one waits: refused
  await assert.rejects(
    planRecoveryStart({ ...input, newOwnerPublicKey: publicKeyOf(STRANGER) }),
    (e) => e.words === refusalWordsFor("RecoveryPending"),
  );
  // the same key twice is refused
  await assert.rejects(
    planRecoveryStart({
      ...input,
      newRecoveryPublicKey: publicKeyOf(NEW_OWNER),
    }),
    StepRefused,
  );
});

test("the same key for the new owner and the new recovery is refused with its own sentence, before any call", async () => {
  const w = await withGrant();
  await assert.rejects(
    planRecoveryStart({
      ...w.step(),
      newOwnerPublicKey: publicKeyOf(NEW_OWNER),
      newRecoveryPublicKey: publicKeyOf(NEW_OWNER),
    }),
    (e) => e instanceof StepRefused && e.words === refusalWordsFor("BadConfig"),
  );
  assert.equal(w.signed.length, 1); // only the grant: nothing was signed for the recovery
});

test("a recovery is not finished while a change of the recovery key is due, and then it says so", async () => {
  const w = await withGrant();
  await w.sendAll(
    await planRecoveryStart({
      ...w.step(),
      newOwnerPublicKey: publicKeyOf(NEW_OWNER),
      newRecoveryPublicKey: publicKeyOf(NEW_RECOVERY),
    }),
  );
  const waiting = (await readAccount(w.fake.read, w.account)).pendingRecovery;
  const after = waiting.readyAt + 1;
  const account = w.fake.chain.accounts.get(w.account);
  // a change that is scheduled but not yet due does not stand in the way
  account.scheduledKey = { hash: keyHash(STRANGER), readyAt: after + 100 };
  const open = await planFinalize({
    chain: w.chain,
    account: w.account,
    now: after,
  });
  assert.equal(open.calls.length, 1);
  // once it is due, finishing is refused until the owner applies it
  account.scheduledKey = { hash: keyHash(STRANGER), readyAt: after };
  await assert.rejects(
    planFinalize({ chain: w.chain, account: w.account, now: after }),
    (e) =>
      e instanceof StepRefused &&
      e.words === refusalWordsFor("RecoveryKeyChangeDue"),
  );
});

test("a recovery that waits can be cancelled, and cancelling twice sends nothing", async () => {
  const w = await withGrant();
  assert.deepEqual((await planRecoveryCancel(w.step())).calls, []);
  await w.sendAll(
    await planRecoveryStart({
      ...w.step(),
      newOwnerPublicKey: publicKeyOf(NEW_OWNER),
      newRecoveryPublicKey: publicKeyOf(NEW_RECOVERY),
    }),
  );
  const plan = await planRecoveryCancel(w.step());
  assert.equal(plan.calls.length, 1);
  assert.equal(plan.signed.keyHash, keyHash(OWNER));
  await w.sendAll(plan);
  assert.equal(await plan.confirm(w.chain), true);
  assert.deepEqual((await planRecoveryCancel(w.step())).calls, []);
});

test("a recovery can be finished only once its wait is over, and the new keys then run the wallet", async () => {
  const w = await withGrant();
  await w.sendAll(
    await planRecoveryStart({
      ...w.step(),
      newOwnerPublicKey: publicKeyOf(NEW_OWNER),
      newRecoveryPublicKey: publicKeyOf(NEW_RECOVERY),
    }),
  );
  const early = {
    chain: w.chain,
    account: w.account,
    now: w.fake.chain.time + DELAY - 1,
  };
  await assert.rejects(
    planFinalize(early),
    (e) => e instanceof StepRefused && /can finish/.test(e.words),
  );
  const ready = { ...early, now: w.fake.chain.time + DELAY };
  w.fake.chain.time += DELAY;
  const plan = await planFinalize(ready);
  assert.equal(plan.calls.length, 1);
  assert.equal(plan.signed, null);
  await w.sendAll(plan);
  assert.equal(await plan.confirm(w.chain), true);
  const state = await readAccount(w.fake.read, w.account);
  assert.equal(state.ownerKeyHash, keyHash(NEW_OWNER));
  assert.equal(state.epoch, 1);
  assert.deepEqual((await planFinalize(ready)).calls, []);
});

test("nothing waiting means nothing to finish", async () => {
  const w = await world();
  await w.sendAll(await w.create());
  const plan = await planFinalize({
    chain: w.chain,
    account: w.account,
    now: w.fake.chain.time,
  });
  assert.deepEqual(plan.calls, []);
  assert.match(plan.words, /No recovery/);
});
