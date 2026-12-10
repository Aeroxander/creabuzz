// The last third of scripts/pq-loop.mjs: money out of the wallet (only the owner's key), recovery (the recovery key starts
// it, the old owner can stop it, anyone finishes it after its wait, and then the old keys and grants are dead), a stolen
// recovery key, a node that does not answer, and the scan for keys in everything that was printed.
import { join } from "node:path";

import { fundPlan } from "../packages/creaton-core/src/pq/funding.ts";
import { AGENT_WORDS } from "../packages/creaton-core/src/pq/agent-words.ts";
import { authorize } from "../packages/creaton-core/src/pq/authorization.ts";
import { PAY_WORDS } from "../packages/creaton-core/src/pq/pq-words.ts";
import {
  finalizeRecoveryCall,
  finalizeRecoveryKeyCall,
  initiateRecoveryCall,
  payCall,
  registerCall,
  scheduleRecoveryKeyCall,
  withdrawCall,
} from "../packages/creaton-core/src/pq/pq-calls.ts";
import {
  checkPinnedCode,
  isRegistered,
  readAccount,
  readBalance,
  readGrant,
} from "../packages/creaton-core/src/pq/pq-reads.ts";
import {
  overHeldWords,
  recoveryWaitingWords,
  refusalWordsFor,
  UNREAD_WORDS,
} from "../packages/creaton-core/src/pq/pq-words.ts";
import {
  planCreate,
  planFinalize,
  planRecoveryCancel,
  planRecoveryStart,
  planWithdraw,
  StepRefused,
} from "../packages/creaton-core/src/pq/steps.ts";
import { jsonRpc } from "./chain-rpc.mjs";
import {
  check,
  checkThat,
  checkThrows,
  leaksIn,
  makeKeyFile,
  note,
  readableFiles,
  runAgent,
  secrets,
  seedOf,
  signerOf,
  step,
  transcript,
  transcriptOfChildren,
  usd,
} from "./pq-loop-kit.mjs";
import { giveGrant } from "./pq-loop-money.mjs";
import { closedPort } from "./storage-loop-nodes.mjs";

const DOLLAR = 1_000_000n;

const planBase = async (w, signer) => ({
  chain: w.chain,
  chainId: w.chainId,
  account: w.F.account,
  signer,
  now: await w.now(),
});

/** What a recovery or a withdrawal must leave alone when it is refused: who the account answers to, and its counters. */
const accountView = (w) => async () => {
  const s = await readAccount(w.read, w.F.account);
  return {
    owner: s.ownerKeyHash,
    recovery: s.recoveryKeyHash,
    epoch: s.epoch,
    ownerNonce: s.ownerNonce,
    recoveryNonce: s.recoveryNonce,
    pending: s.pendingRecovery,
    pendingKey: s.pendingRecoveryKey,
    wallet: await readBalance(w.read, w.pot.dollar, w.F.account),
    founder: await readBalance(w.read, w.pot.dollar, w.people.founder),
  };
};

/** A message signed by a key's seed file, as an authorization for the account's next step of that kind. */
async function signedBy(w, key, kind, values, { role = "owner" } = {}) {
  const s = await readAccount(w.read, w.F.account);
  return authorize(
    key.seed ?? seedOf(key),
    { chainId: w.chainId, account: w.F.account, epoch: s.epoch },
    kind,
    role === "owner" ? s.ownerNonce : s.recoveryNonce,
    { ...values, deadline: (await w.now()) + 600 },
  );
}

export async function stepWithdraw(w) {
  step(
    "the founder takes money out to their own account: only the owner key can",
  );
  const view = accountView(w);
  const account = w.F.account;
  const held = await readBalance(w.read, w.pot.dollar, account);
  const amount = 5n * DOLLAR;
  const state = await readAccount(w.read, account);
  const input = async (over = {}) => ({
    ...(await planBase(w, signerOf(w.F.owner))),
    dollar: w.pot.dollar,
    to: w.people.founder,
    amount,
    sinceNonce: state.ownerNonce,
    ...over,
  });
  const plan = await planWithdraw(await input());
  check("planWithdraw returns one call", plan.calls.length, 1);
  const before = await view();
  await w.send(w.keys["gas-payer"], plan.calls, "withdraw $5");
  const after = await view();
  check("the wallet fell by exactly $5", before.wallet - after.wallet, amount);
  check(
    "the founder's own account rose by exactly $5",
    after.founder - before.founder,
    amount,
  );
  check(
    "the owner's nonce moved on by one",
    after.ownerNonce - before.ownerNonce,
    1n,
  );
  checkThat(
    "the plan confirms it from the chain",
    (await plan.confirm(w.chain)) === true,
  );
  const again = await planWithdraw(await input());
  check(
    "pressing it again (same starting nonce) returns no calls, so money is never taken out twice",
    again.calls.length,
    0,
  );
  await checkThrows(
    "more than the wallet holds is refused before anything is signed",
    async () =>
      planWithdraw(
        await input({ amount: held + 1n, sinceNonce: after.ownerNonce }),
      ),
    (e) => e instanceof StepRefused && e.words === overHeldWords(after.wallet),
  );
  const agentSigner = (kind, values, where, nonce) =>
    authorize(w.A.agent.seed, where, kind, nonce, values);
  await checkThrows(
    "a withdraw signed by the agent's key is refused by the planner (it is not the owner's key)",
    async () =>
      planWithdraw(
        await input({ signer: agentSigner, sinceNonce: after.ownerNonce }),
      ),
    (e) => e instanceof StepRefused && e.words === refusalWordsFor("WrongKey"),
  );
  const handMade = async (key, label) => {
    const auth = await signedBy(w, key, "withdraw", {
      token: w.pot.dollar,
      to: w.people.outsider,
      amount: 1n * DOLLAR,
    });
    await w.mustRevert(
      w.keys["gas-payer"],
      withdrawCall(account, auth),
      "WrongKey",
      label,
      view,
    );
  };
  await handMade(
    { seed: w.A.agent.seed },
    "a withdraw signed by the agent's key, sent by hand",
  );
  await handMade(
    w.F.recovery,
    "a withdraw signed by the recovery key, sent by hand",
  );
  note(`the wallet holds ${usd(after.wallet)}`);
}

export async function stepRecovery(w) {
  step(
    "recovery: the recovery key starts it, the old owner can stop it, anyone finishes it after its wait",
  );
  const account = w.F.account;
  const view = accountView(w);
  const dir = join(w.stateDir, "founder");
  const g4 = await giveGrant(w, "loop-grant-4", {
    recipients: w.people.x,
    perPayment: "4",
    total: "8",
  });
  const live = await runAgent(["status", ...w.agentBase(g4.name)], {
    clockOffsetMs: await w.refreshOffset(),
  });
  check(
    "a grant made now is live (it will be dead after the recovery)",
    live.json?.grant?.status,
    "live",
  );

  const owner2 = makeKeyFile(dir, "owner-2");
  const recovery2 = makeKeyFile(dir, "recovery-2");
  const startInput = async (signer = signerOf(w.F.recovery)) => ({
    ...(await planBase(w, signer)),
    newOwnerPublicKey: owner2.publicKey,
    newRecoveryPublicKey: recovery2.publicKey,
  });
  const start = await planRecoveryStart(await startInput());
  check(
    "planRecoveryStart returns three calls: save the two new keys, then start",
    start.calls.length,
    3,
  );
  await w.send(w.keys["gas-payer"], start.calls, "start the recovery");
  const waiting = (await readAccount(w.read, account)).pendingRecovery;
  check(
    "the recovery is waiting for the new keys",
    `${waiting?.newOwnerKeyHash}|${waiting?.newRecoveryKeyHash}`,
    `${owner2.keyHash}|${recovery2.keyHash}`,
  );
  const wait = waiting.readyAt - (await w.now());
  checkThat(
    `it can finish in about the account's 60 seconds (${wait} s from now)`,
    wait > 0 && wait <= 60,
  );
  await w.mustRevert(
    w.keys["gas-payer"],
    finalizeRecoveryCall(account),
    "TooEarly",
    "finishing the recovery before its wait is over",
    view,
  );
  const asked = await w.now();
  await checkThrows(
    "the planner refuses to finish it too, with the time it can finish",
    async () => planFinalize({ chain: w.chain, account, now: asked }),
    (e) =>
      e instanceof StepRefused &&
      e.words === recoveryWaitingWords(waiting.readyAt, asked),
  );

  const cancel = await planRecoveryCancel(
    await planBase(w, signerOf(w.F.owner)),
  );
  check("the old owner cancels: one call", cancel.calls.length, 1);
  await w.send(w.keys["gas-payer"], cancel.calls, "cancel the recovery");
  check(
    "the recovery is gone, and the account answers to the old keys",
    `${(await readAccount(w.read, account)).pendingRecovery}|${(await readAccount(w.read, account)).ownerKeyHash}`,
    `null|${w.F.owner.keyHash}`,
  );

  const start2 = await planRecoveryStart(await startInput());
  check(
    "started again, the new keys are saved already: only the start is sent",
    start2.calls.length,
    1,
  );
  await w.send(w.keys["gas-payer"], start2.calls, "start the recovery again");
  await w.moveClock(61);
  const finish = await planFinalize({
    chain: w.chain,
    account,
    now: await w.now(),
  });
  check(
    "after the wait, planFinalize returns one call",
    finish.calls.length,
    1,
  );
  const epochBefore = (await readAccount(w.read, account)).epoch;
  await w.send(
    w.keys["gas-payer"],
    finish.calls,
    "finish the recovery (anyone may)",
  );
  const now = await readAccount(w.read, account);
  check(
    "the account now answers to the new owner key",
    now.ownerKeyHash,
    owner2.keyHash,
  );
  check("... and the new recovery key", now.recoveryKeyHash, recovery2.keyHash);
  check("... its epoch rose by one", now.epoch, epochBefore + 1);
  check("... and no recovery is waiting", now.pendingRecovery, null);
  checkThat(
    "the plan confirms it from the chain",
    (await finish.confirm(w.chain)) === true,
  );

  const oldWithdraw = await signedBy(w, w.F.owner, "withdraw", {
    token: w.pot.dollar,
    to: w.people.outsider,
    amount: 1n * DOLLAR,
  });
  await w.mustRevert(
    w.keys["gas-payer"],
    withdrawCall(account, oldWithdraw),
    "WrongKey",
    "the old owner key's withdraw",
    view,
  );
  const oldStart = await signedBy(
    w,
    w.F.recovery,
    "initiateRecovery",
    { newOwnerKeyHash: owner2.keyHash, newRecoveryKeyHash: recovery2.keyHash },
    { role: "recovery" },
  );
  await w.mustRevert(
    w.keys["gas-payer"],
    initiateRecoveryCall(account, oldStart),
    "WrongKey",
    "the old recovery key starting a recovery",
    view,
  );

  const g4Now = await readGrant(w.read, account, g4.id);
  check(
    "the grant made before the recovery is still there but dead (an earlier epoch)",
    `${g4Now.epoch}|${g4Now.epoch < now.epoch}`,
    `${epochBefore}|true`,
  );
  const gone = await runAgent(
    ["pay", "--to", w.people.x, "--amount", "1", ...w.agentBase(g4.name)],
    { clockOffsetMs: await w.refreshOffset() },
  );
  check("the agent's payment under it is refused: exit 3", gone.code, 3);
  check(
    "... in the shared sentence for a grant that ended with every grant or a recovery",
    gone.json?.words,
    PAY_WORDS.otherEpoch,
  );
  const handPay = async () => {
    const auth = authorize(
      w.A.agent.seed,
      { chainId: w.chainId, account, epoch: now.epoch },
      "pay",
      g4Now.nonce,
      {
        grantId: g4.id,
        token: g4Now.token,
        to: w.people.x,
        amount: 1n * DOLLAR,
        deadline: (await w.now()) + 300,
      },
    );
    return payCall(account, auth);
  };
  await w.mustRevert(
    w.keys["gas-payer"],
    await handPay(),
    "GrantNotLive",
    "a payment under it, signed and sent by hand",
    view,
  );
  const list = await w.grantList();
  check(
    "the list says that grant was ended by a recovery",
    list.rows.find((r) => r.grant.grantId === g4.id)?.status,
    "ended-by-recovery",
  );

  // the new owner takes out the rest
  w.F.owner = owner2;
  w.F.recovery = recovery2;
  const rest = await readBalance(w.read, w.pot.dollar, account);
  const state = await readAccount(w.read, account);
  const take = await planWithdraw({
    ...(await planBase(w, signerOf(owner2))),
    dollar: w.pot.dollar,
    to: w.people.founder,
    amount: rest,
    sinceNonce: state.ownerNonce,
  });
  const founderBefore = await readBalance(
    w.read,
    w.pot.dollar,
    w.people.founder,
  );
  await w.send(
    w.keys["gas-payer"],
    take.calls,
    "the new owner withdraws the rest",
  );
  check(
    `the new owner took out the rest (${usd(rest)}) and the wallet is empty`,
    await readBalance(w.read, w.pot.dollar, account),
    0n,
  );
  check(
    "... all of it reached the founder's account",
    (await readBalance(w.read, w.pot.dollar, w.people.founder)) - founderBefore,
    rest,
  );

  // a stolen recovery key: the owner replaces it, and the old one can no longer start a recovery
  const recovery3 = makeKeyFile(dir, "recovery-3");
  if (!(await isRegistered(w.read, w.parts.registry, recovery3.keyHash)))
    await w.send(
      w.keys["gas-payer"],
      [registerCall(w.parts.registry, recovery3.publicKey)],
      "save the new recovery key",
    );
  const schedule = await signedBy(w, owner2, "scheduleRecoveryKey", {
    newRecoveryKeyHash: recovery3.keyHash,
  });
  await w.send(
    w.keys["gas-payer"],
    [scheduleRecoveryKeyCall(account, schedule)],
    "schedule a new recovery key",
  );
  const pendingKey = (await readAccount(w.read, account)).pendingRecoveryKey;
  check(
    "the new recovery key is waiting to take over",
    pendingKey?.newRecoveryKeyHash,
    recovery3.keyHash,
  );
  await w.mustRevert(
    w.keys["gas-payer"],
    finalizeRecoveryKeyCall(account),
    "TooEarly",
    "finishing the key change before its wait is over",
    view,
  );
  await w.moveClock(61);
  await w.send(
    w.keys["gas-payer"],
    [finalizeRecoveryKeyCall(account)],
    "finish the recovery key change (anyone may)",
  );
  check(
    "the account's recovery key is now the new one",
    (await readAccount(w.read, account)).recoveryKeyHash,
    recovery3.keyHash,
  );
  const stolen = await signedBy(
    w,
    recovery2,
    "initiateRecovery",
    { newOwnerKeyHash: owner2.keyHash, newRecoveryKeyHash: recovery2.keyHash },
    { role: "recovery" },
  );
  await w.mustRevert(
    w.keys["gas-payer"],
    initiateRecoveryCall(account, stolen),
    "WrongKey",
    "the replaced recovery key starting a recovery",
    view,
  );
  await checkThrows(
    "the planner refuses a recovery signed by the replaced key",
    async () =>
      planRecoveryStart({
        ...(await planBase(w, signerOf(recovery2))),
        newOwnerPublicKey: owner2.publicKey,
        newRecoveryPublicKey: recovery2.publicKey,
      }),
    (e) => e instanceof StepRefused && e.words === refusalWordsFor("WrongKey"),
  );
  const control = await planRecoveryStart({
    ...(await planBase(w, signerOf(recovery3))),
    newOwnerPublicKey: owner2.publicKey,
    newRecoveryPublicKey: recovery2.publicKey,
  });
  check(
    "the new recovery key can start one (so the refusal above is about the key, not the setup)",
    control.calls.length,
    1,
  );
  await w.send(
    w.keys["gas-payer"],
    control.calls,
    "start a recovery with the new recovery key",
  );
  check(
    "... and it is waiting",
    (await readAccount(w.read, account)).pendingRecovery !== null,
    true,
  );
  const stop = await planRecoveryCancel(await planBase(w, signerOf(owner2)));
  await w.send(w.keys["gas-payer"], stop.calls, "the owner cancels it");
  check(
    "... and the owner stopped it",
    (await readAccount(w.read, account)).pendingRecovery,
    null,
  );
}

export async function stepFailedReads(w) {
  step(
    "a node that does not answer: reads fail and plans refuse; the program never says it paid or was refused",
  );
  const port = await closedPort();
  const url = `http://127.0.0.1:${port}`;
  const dead = jsonRpc(url, { timeoutMs: 3_000 });
  const read = (to, data) => dead("eth_call", [{ to, data }, "latest"]);
  const readCode = (address) => dead("eth_getCode", [address, "latest"]);
  const chain = { read, readCode };
  const account = w.F.account;
  await checkThrows("readAccount from it throws", () =>
    readAccount(read, account),
  );
  await checkThrows("readBalance from it throws", () =>
    readBalance(read, w.pot.dollar, account),
  );
  await checkThrows(
    "readGrant from it throws, it does not say 'no grant'",
    () => readGrant(read, account, w.G.g1.id),
  );
  const pins = await checkPinnedCode(chain, w.network.factory);
  check(
    "checkPinnedCode against it is not ok",
    `${pins.ok}|${pins.reason}`,
    "false|unreadable",
  );
  await checkThrows("the founder's withdraw plan refuses", async () =>
    planWithdraw({
      chain,
      chainId: w.chainId,
      account,
      signer: signerOf(w.F.owner),
      now: await w.now(),
      dollar: w.pot.dollar,
      to: w.people.founder,
      amount: DOLLAR,
      sinceNonce: 0n,
    }),
  );
  await checkThrows("the wallet-making plan refuses", async () =>
    planCreate({
      chain,
      factory: w.network.factory,
      registry: w.parts.registry,
      account,
      ownerPublicKey: w.F.owner.publicKey,
      recoveryPublicKey: w.F.recovery.publicKey,
      recoveryDelay: 60,
      salt: w.F.salt,
    }),
  );
  const unread = fundPlan({
    numbers: {
      windDown: null,
      runner: { address: w.people.founder, isPair: false, signers: null },
      contracts: { treasury: w.pot.treasury },
      allowance: { box: 0n, ratePpm: 2000 },
      limits: { maxRatePpm: 2000 },
      asOf: { block: 0, time: 0 },
    },
    me: w.people.founder,
    state: undefined,
    wallet: account,
    amount: "1",
    paused: false,
  });
  check(
    "funding with an allowance that could not be read sends nothing, and says so",
    `${unread.send}|${unread.notOffered}`,
    `null|${UNREAD_WORDS}`,
  );
  for (const command of ["status", "pay"]) {
    const extra =
      command === "pay" ? ["--to", w.people.x, "--amount", "1"] : [];
    const r = await runAgent(
      [command, ...extra, ...w.agentBase(w.G.g1.name, url)],
      { clockOffsetMs: await w.refreshOffset(), timeoutMs: 20_000 },
    );
    check(
      `the program's ${command} against it exits 1 (failed) and within its bound`,
      `${r.code}|${r.ms < 15_000}`,
      "1|true",
    );
    check(
      `... says the network could not be read, and not that anything was paid or refused`,
      `${r.json?.ok}|${r.json?.refused ?? false}|${r.json?.words}`,
      `false|false|${AGENT_WORDS.unreadable}`,
    );
  }
}

export async function stepSecrets(w) {
  step(
    "no seed or key was printed anywhere: everything the run said, the program's output, anvil's log and the others, scanned for each by value",
  );
  const planted = `a line that carries a key by mistake: ${[...secrets][0]}`;
  checkThat(
    "the scan notices a key that is planted in a line (so a clean result means something)",
    leaksIn(planted).length === 1,
  );
  checkThat(
    `${secrets.size} seeds and keys are looked for (the founder's, the agent's, the gas keys' and anvil's own)`,
    secrets.size >= 12,
  );
  const skip = [
    join(w.stateDir, "keys"),
    join(w.stateDir, "founder"),
    w.A.files.key,
    w.A.files.gas,
  ];
  const sources = [
    ["the driver's own output", transcript.join("\n")],
    [
      "the program's output (every run, stdout and stderr)",
      transcriptOfChildren.join("\n"),
    ],
    ...readableFiles(w.stateDir, skip).map(([path, text]) => [
      path.replace(`${w.stateDir}/`, "the file "),
      text,
    ]),
  ];
  for (const [what, text] of sources)
    check(`${what} carries no key`, leaksIn(text), []);
}
