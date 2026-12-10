// The first half of scripts/pq-loop.mjs: the PQ contracts are what pins.json lists (and a look-alike is refused), the
// founder makes the agent wallet (and a creation cut short is finished without repeating), funds it from the allowance,
// and gives an agent its first grant. Every decision is the shared package's; this file reads the chain, sends what the
// planners return, and checks the figures.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { encodeCall } from "../packages/creaton-core/src/pot/abi-codec.ts";
import { TREASURY_ABI } from "../packages/creaton-core/src/pot/abis.generated.ts";
import { drawCall } from "../packages/creaton-core/src/pot/pot-calls.ts";
import { readAllowanceState } from "../packages/creaton-core/src/pot/pot-state.ts";
import { drawableNow } from "../packages/creaton-core/src/pot/runner/allowance-plan.ts";
import { overBoxWords } from "../packages/creaton-core/src/pot/runner/runner-words.ts";
import { encodeParameters } from "../packages/creaton-core/src/launchpad/evmAbi.ts";
import { parseAgentKey } from "../packages/creaton-core/src/pq/agent-key.ts";
import {
  committedOf,
  FUNDING_RULE,
  fundPlan,
  fundRecheck,
  grantCeiling,
  NOT_THE_RUNNER_WORDS,
} from "../packages/creaton-core/src/pq/funding.ts";
import { planGrant } from "../packages/creaton-core/src/pq/grant-rules.ts";
import {
  fromHex,
  hex,
  keccak,
  utf8,
} from "../packages/creaton-core/src/pq/hex.ts";
import {
  envFromPqDeployments,
  parsePqNetwork,
} from "../packages/creaton-core/src/pq/pq-network.ts";
import {
  listGrants,
  readPqLog,
} from "../packages/creaton-core/src/pq/pq-logs.ts";
import {
  checkAccountCode,
  checkPinnedCode,
  isRegistered,
  predictAddress,
  readAccount,
  readBalance,
  readGrant,
} from "../packages/creaton-core/src/pq/pq-reads.ts";
import {
  exactDollars,
  GRANT_WORDS,
  PINS_REFUSED_WORDS,
} from "../packages/creaton-core/src/pq/pq-words.ts";
import {
  planCreate,
  planGrantStep,
  StepRefused,
} from "../packages/creaton-core/src/pq/steps.ts";
import {
  keyHashesOf,
  newWalletRecord,
  parseWalletRecord,
  serializeWalletRecord,
} from "../packages/creaton-core/src/pq/wallet-record.ts";
import { readAgentKeyFile, readGasKeyFile } from "./pq-agent-files.mjs";
import { grantIdOf } from "./pq-agent-config.mjs";
import {
  check,
  checkThat,
  checkThrows,
  keepSecret,
  makeKeyFile,
  note,
  runAgent,
  say,
  signerOf,
  step,
  usd,
} from "./pq-loop-kit.mjs";

const DOLLAR = 1_000_000n;
const RECOVERY_DELAY = 60;

/** The pot's numbers for the founder's project, as the allowance rules read them (the chain's own figures win here). */
const numbersOf = (w) => ({
  windDown: null,
  runner: { address: w.people.founder, isPair: false, signers: null },
  contracts: { treasury: w.pot.treasury },
  allowance: { box: 0n, ratePpm: 2000 },
  limits: { maxRatePpm: 2000 },
  asOf: { block: 0, time: 0 },
});

const dayOf = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);

// ---- what the page reads

/** The grants as the page lists them, from the account's logs and the account's own answers. */
async function grantList(w) {
  const look = await readPqLog({
    logs: w.logs,
    account: w.F.account,
    fromBlock: w.network.fromBlock,
  });
  const account = await readAccount(w.read, w.F.account);
  return listGrants({
    read: w.read,
    account: w.F.account,
    look,
    epoch: account.epoch,
    now: await w.now(),
  });
}

/** Everything the founder's page would read before a grant: what the wallet holds, what is free, what is promised. */
async function grantInputs(w) {
  const held = await readBalance(w.read, w.pot.dollar, w.F.account);
  const state = await readAllowanceState(w.read, w.pot.treasury);
  const freeToday = drawableNow(numbersOf(w), state);
  const list = await grantList(w);
  const committed = committedOf(
    list.rows.map((row) => ({
      remaining: row.grant.remaining,
      status: row.status,
    })),
  );
  return {
    held,
    freeToday,
    committed,
    ceiling: grantCeiling({ held, freeToday, committed }),
  };
}

/**
 * The shared `planGrant` for what the founder typed, and the grant it gives (`params`) with its end set `hours` hours from
 * now (the page offers end days only; the loop needs a grant that ends while it runs).
 */
async function planForm(w, form, { grantId, hours = 1, inputs = null }) {
  const now = await w.now();
  const read = inputs ?? (await grantInputs(w));
  const state = await readAccount(w.read, w.F.account);
  const plan = planGrant({
    form: { endDay: dayOf(now + 86_400), ...form },
    grantId,
    dollar: w.pot.dollar,
    account: w.F.account,
    ownerKeyHash: state.ownerKeyHash,
    recoveryKeyHash: state.recoveryKeyHash,
    held: read.held,
    freeToday: read.freeToday,
    committed: read.committed,
    now,
  });
  const params = plan.params
    ? { ...plan.params, validUntil: now + hours * 3_600 }
    : null;
  return { plan, params, now, inputs: read };
}

/** The input of the shared grant step: the wallet, the grant, the agent's key, and who signs (the owner, unless told). */
const stepInput = (w, params, now, signer = signerOf(w.F.owner)) => ({
  chain: w.chain,
  chainId: w.chainId,
  account: w.F.account,
  signer,
  now,
  grant: params,
  agentPublicKey: w.A.key.publicKey,
});

/**
 * Give a grant the way the page does: planGrant for what the founder typed (over `w.baseForm`), then planGrantStep, then
 * what it returns is sent. Gives `{id, name, params}`. Used for the grants after the first.
 */
export async function giveGrant(w, name, over, hours = 1) {
  const id = grantIdOf(name);
  const planned = await planForm(
    w,
    { ...w.baseForm, ...over },
    { grantId: id, hours },
  );
  check(
    `${name}: planGrant accepts what the founder typed`,
    planned.plan.ok,
    true,
  );
  const plan = await planGrantStep(stepInput(w, planned.params, planned.now));
  check(
    `${name}: the agent's key is saved already, so only the grant is sent`,
    plan.calls.length,
    1,
  );
  await w.send(w.keys["gas-payer"], plan.calls, `give ${name}`);
  const grant = await readGrant(w.read, w.F.account, id);
  checkThat(
    `${name} is on the chain and live`,
    grant !== null && grant.live === true,
  );
  return { id, name, params: planned.params };
}

// ---- the steps

export async function stepDeployChecks(w) {
  const { dep } = w;
  step(
    "the agent wallet's contracts, deployed by DeployPq.s.sol: every code is the code pins.json lists",
  );
  const network = parsePqNetwork({
    ...envFromPqDeployments(dep),
    VITE_CREATON_CHAIN_ID: String(dep.chainId),
  });
  checkThat(
    "the deployments file names a network the build accepts (a test network, the pinned version)",
    network !== null,
  );
  w.network = network;
  w.chain = { read: w.read, readCode: w.readCode };
  check(
    "the file was made for the play dollar the pot uses",
    String(dep.dollar).toLowerCase(),
    w.pot.dollar,
  );
  const pinned = await checkPinnedCode(w.chain, network.factory);
  checkThat(
    "checkPinnedCode is ok for the deployed factory and everything it names",
    pinned.ok === true,
  );
  w.parts = pinned.parts;
  for (const name of ["implementation", "verifier", "registry", "helper"])
    check(
      `the factory names the ${name} the deploy script wrote`,
      pinned.parts[name],
      String(dep[name]).toLowerCase(),
    );
  note(
    `factory ${network.factory}, key registry ${pinned.parts.registry}, verifier ${pinned.parts.verifier}`,
  );

  // a look-alike: the verifier's own code with one byte changed in the part that is never run (its metadata tail), and the
  // real factory built over it. Every address it names reads right; only the code hash tells it from the pinned verifier.
  const factoryCode = JSON.parse(readFileSync(w.factoryArtifact, "utf8"))
    .bytecode.object;
  const verifierCode = fromHex(await w.readCode(pinned.parts.verifier));
  verifierCode[verifierCode.length - 20] ^= 0xff;
  const lookVerifier = await deployRaw(w, creationOf(verifierCode));
  const lookAlike = await deployRaw(
    w,
    `${factoryCode}${encodeParameters(["address", "address"], [lookVerifier, pinned.parts.registry]).slice(2)}`,
  );
  note(
    `a look-alike factory over a verifier with one byte changed: ${lookAlike}`,
  );
  const refused = await checkPinnedCode(w.chain, lookAlike);
  check(
    "the look-alike factory is refused (its verifier's code is not the pinned code)",
    refused.ok,
    false,
  );
  check(
    "... because the code is different, with the plain sentence",
    `${refused.reason}|${refused.words}`,
    `different|${PINS_REFUSED_WORDS.different}`,
  );
  const overRegistry = await deployRaw(
    w,
    `${factoryCode}${encodeParameters(["address", "address"], [pinned.parts.registry, pinned.parts.registry]).slice(2)}`,
  );
  check(
    "the real factory built over the registry's address in the verifier's place is refused too",
    (await checkPinnedCode(w.chain, overRegistry)).ok,
    false,
  );
  const standIn = await deployRaw(w, "0x6005600c60003960056000f360206000f3");
  const empty = await checkPinnedCode(w.chain, standIn);
  check(
    "a stand-in contract that answers every call with zeros is refused too",
    empty.ok,
    false,
  );
  const notWallet = await checkAccountCode(
    w.readCode,
    w.people.x,
    pinned.parts,
  );
  check("an ordinary account is not taken for a wallet", notWallet.ok, false);
}

/** The creation code that makes a contract whose code is `runtime` (the same wrapper the deploy script uses for the helper). */
const creationOf = (runtime) =>
  `0x61${runtime.length.toString(16).padStart(4, "0")}8061000b5f395ff3${hex(runtime).slice(2)}`;

/** Deploy `data` as a contract from anvil's first (unlocked) account; gives its address. Test fixtures only. */
async function deployRaw(w, data) {
  const [from] = await w.accounts();
  const hash = await w.rpc("eth_sendTransaction", [
    { from, data, gas: "0x7a1200" },
  ]);
  for (let i = 0; i < 500; i += 1) {
    const receipt = await w.rpc("eth_getTransactionReceipt", [hash]);
    if (receipt) {
      if (receipt.status !== "0x1" || !receipt.contractAddress)
        throw new Error("a fixture contract was not made");
      return receipt.contractAddress.toLowerCase();
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("a fixture contract has no receipt");
}

export async function stepCreate(w) {
  step(
    "the founder makes the agent wallet: an owner key and a recovery key (seeds in a mode-600 folder), saved, then the account",
  );
  const dir = join(w.stateDir, "founder");
  const owner = makeKeyFile(dir, "owner");
  const recovery = makeKeyFile(dir, "recovery");
  const salt = keccak(utf8("pq-loop wallet 1"));
  const config = {
    ownerKeyHash: owner.keyHash,
    recoveryKeyHash: recovery.keyHash,
    recoveryDelay: RECOVERY_DELAY,
    salt,
  };
  const account = await predictAddress(w.read, w.network.factory, config);
  const record = newWalletRecord({
    chainId: w.chainId,
    factory: w.network.factory,
    account,
    salt,
    recoveryDelay: RECOVERY_DELAY,
    ownerPublicKey: owner.publicKey,
    recoveryPublicKey: recovery.publicKey,
  });
  checkThat(
    "the wallet's public record reads back, and holds no seed",
    parseWalletRecord(serializeWalletRecord(record)) !== null,
  );
  w.F = { owner, recovery, account, record, salt };
  const input = {
    chain: w.chain,
    factory: w.network.factory,
    registry: w.parts.registry,
    account,
    ownerPublicKey: owner.publicKey,
    recoveryPublicKey: recovery.publicKey,
    recoveryDelay: RECOVERY_DELAY,
    salt,
  };
  const plan = await planCreate(input);
  check(
    "planCreate returns three calls: save the owner key, save the recovery key, make the account",
    plan.calls.length,
    3,
  );
  await w.send(w.keys["gas-payer"], plan.calls, "create the wallet");
  const state = await readAccount(w.read, account);
  check(
    "the account's owner key hash is the one made",
    state.ownerKeyHash,
    owner.keyHash,
  );
  check(
    "the account's recovery key hash is the one made",
    state.recoveryKeyHash,
    recovery.keyHash,
  );
  check("the account starts at epoch 0", state.epoch, 0);
  check(
    "the recovery delay is 60 seconds",
    state.recoveryDelay,
    RECOVERY_DELAY,
  );
  check("no recovery is waiting", state.pendingRecovery, null);
  check(
    "it was made by the factory the build names",
    state.factory,
    w.network.factory,
  );
  const code = await checkAccountCode(w.readCode, account, w.parts);
  checkThat(
    "its code is exactly a clone of the pinned implementation",
    code.ok === true,
  );
  note(`wallet ${account} (a clone of ${w.parts.implementation})`);
  const again = await planCreate(input);
  check("planCreate again returns no calls", again.calls.length, 0);
  check(
    "... and says the wallet is made",
    again.words,
    "The wallet is already made.",
  );
  checkThat(
    "... and confirms it from the chain",
    (await again.confirm(w.chain)) === true,
  );

  // a creation cut short on purpose, finished from the wallet's public record alone, without repeating a step
  const scratchOwner = makeKeyFile(dir, "scratch-owner");
  const scratchRecovery = makeKeyFile(dir, "scratch-recovery");
  const scratchSalt = keccak(utf8("pq-loop wallet scratch"));
  const scratchConfig = {
    ownerKeyHash: scratchOwner.keyHash,
    recoveryKeyHash: scratchRecovery.keyHash,
    recoveryDelay: RECOVERY_DELAY,
    salt: scratchSalt,
  };
  const scratchAccount = await predictAddress(
    w.read,
    w.network.factory,
    scratchConfig,
  );
  const scratchRecord = serializeWalletRecord(
    newWalletRecord({
      chainId: w.chainId,
      factory: w.network.factory,
      account: scratchAccount,
      salt: scratchSalt,
      recoveryDelay: RECOVERY_DELAY,
      ownerPublicKey: scratchOwner.publicKey,
      recoveryPublicKey: scratchRecovery.publicKey,
    }),
  );
  const scratchInput = (rec) => ({
    chain: w.chain,
    factory: w.network.factory,
    registry: w.parts.registry,
    account: rec.account,
    ownerPublicKey: rec.ownerPublicKey,
    recoveryPublicKey: rec.recoveryPublicKey,
    recoveryDelay: rec.recoveryDelay,
    salt: rec.salt,
  });
  const full = await planCreate(scratchInput(parseWalletRecord(scratchRecord)));
  check(
    "a second wallet: planCreate returns three calls",
    full.calls.length,
    3,
  );
  await w.send(
    w.keys["gas-payer"],
    full.calls.slice(0, 1),
    "create the second wallet, first call only",
  );
  checkThat(
    "cut short: its owner key is saved and the account is not made",
    (await isRegistered(w.read, w.parts.registry, scratchOwner.keyHash)) ===
      true && (await readCodeOf(w, scratchAccount)) === false,
  );
  const rest = await planCreate(scratchInput(parseWalletRecord(scratchRecord))); // as after a reload: from the record
  check(
    "planned again from the record, only the rest is returned (two calls)",
    rest.calls.length,
    2,
  );
  checkThat(
    "... which are the other two calls, not the first again",
    rest.calls[0].data === full.calls[1].data &&
      rest.calls[1].data === full.calls[2].data,
  );
  checkThat(
    "... and the plan's name for the step changed",
    rest.detail !== full.detail,
  );
  await w.send(w.keys["gas-payer"], rest.calls, "finish the second wallet");
  const finished = await planCreate(
    scratchInput(parseWalletRecord(scratchRecord)),
  );
  check("finished, a third plan returns no calls", finished.calls.length, 0);
  check(
    "the keys in the record hash to the keys the account holds",
    (await readAccount(w.read, scratchAccount)).ownerKeyHash,
    keyHashesOf(parseWalletRecord(scratchRecord)).ownerKeyHash,
  );
}

async function readCodeOf(w, address) {
  const code = await w.readCode(address);
  return code.length > 2;
}

export async function stepFund(w) {
  step(
    "the founder moves today's allowance into the agent wallet: the pot's own draw, planned by fundPlan",
  );
  say(`         the rule: ${FUNDING_RULE}`);
  const founder = w.keys.founder;
  const account = w.F.account;
  await w.send(
    w.keys["gas-payer"],
    [
      {
        to: w.pot.treasury,
        data: encodeCall(TREASURY_ABI, "settle", []),
        value: "0x0",
      },
    ],
    "settle the allowance",
  );
  const state = await readAllowanceState(w.read, w.pot.treasury);
  const numbers = numbersOf(w);
  const free = drawableNow(numbers, state);
  checkThat(
    `the allowance has built up: ${usd(free)} is free to move in (the box's cap is ${usd(state.boxCap)})`,
    free > 0n,
  );
  const plan = (amount, me = w.people.founder, st = state) =>
    fundPlan({
      numbers,
      me,
      state: st,
      wallet: account,
      amount,
      paused: false,
    });

  const over = plan(exactDollars(free + 1n));
  check("more than the box: fundPlan sends nothing", over.send, null);
  check(
    "... and says what the box holds",
    over.draw.amountProblem,
    overBoxWords(free),
  );
  const notRunner = plan(exactDollars(free), w.people.x);
  check(
    "a person who does not run the project is offered nothing",
    notRunner.notOffered,
    NOT_THE_RUNNER_WORDS,
  );
  const snapshot = async () => ({
    wallet: await readBalance(w.read, w.pot.dollar, account),
    treasury: await readBalance(w.read, w.pot.dollar, w.pot.treasury),
  });
  await w.mustRevert(
    founder,
    drawCall({ treasury: w.pot.treasury, to: account, amount: free * 2n }),
    "TooMuch",
    "a draw of twice the box, made by hand",
    snapshot,
  );

  const good = plan(exactDollars(free));
  check("the draw of exactly what is free is offered", good.notOffered, null);
  check("... sent by the runner alone", good.send?.through, "alone");
  check("... as one call", good.send?.calls.length, 1);
  check(
    "the read made right before sending finds the box still holds it",
    fundRecheck(
      numbers,
      free,
      await readAllowanceState(w.read, w.pot.treasury),
    ),
    null,
  );
  const before = await snapshot();
  await w.send(
    founder,
    good.send.calls,
    "draw the allowance to the agent wallet",
  );
  const after = await snapshot();
  check(
    "the wallet now holds exactly what was drawn",
    after.wallet - before.wallet,
    free,
  );
  check(
    "the Treasury's dollars fell by exactly that",
    before.treasury - after.treasury,
    free,
  );
  const box = (await readAllowanceState(w.read, w.pot.treasury)).box;
  checkThat(`the box fell to ${usd(box)}`, box < free);
  w.F.funded = free;
  note(`the wallet holds ${usd(after.wallet)}`);
}

export async function stepGrant(w) {
  step(
    "the agent's own key (the real program), and the founder's first grant to it: two recipients, $5 each time, $12 in all, one hour",
  );
  const agentDir = join(w.stateDir, "agent");
  const files = {
    key: join(agentDir, "agent.json"),
    gas: join(agentDir, "gas.key"),
    pub: join(agentDir, "agent.pub.json"),
  };
  const made = await runAgent(["keygen", "--out", files.key]);
  check("keygen exits 0", made.code, 0);
  const agent = readAgentKeyFile(files.key);
  keepSecret(agent.seed);
  check(
    "it printed the key's hash and no seed",
    made.json.keyHash,
    agent.keyHash,
  );
  const gasMade = await runAgent(["gas-keygen", "--out", files.gas]);
  check("gas-keygen exits 0", gasMade.code, 0);
  const gas = readGasKeyFile(files.gas);
  keepSecret(gas.key);
  check("it printed the gas key's address", gasMade.json.address, gas.address);
  const [funder] = await w.accounts();
  const sent = await w.rpc("eth_sendTransaction", [
    { from: funder, to: gas.address, value: "0x6f05b59d3b20000" },
  ]);
  checkThat(
    "the agent's gas key is given some of the test network's coin (it has no say over the wallet)",
    typeof sent === "string",
  );
  const printed = await runAgent([
    "pubkey",
    "--key",
    files.key,
    "--out",
    files.pub,
  ]);
  check("pubkey exits 0", printed.code, 0);
  const key = parseAgentKey(printed.out.trim());
  checkThat(
    "the founder's page reads the line the agent printed",
    key.ok === true,
  );
  check("... it is the agent's key", key.keyHash, agent.keyHash);
  const fromFile = parseAgentKey(readFileSync(files.pub, "utf8"));
  check(
    "the small file it saved reads as the same key",
    fromFile.ok && fromFile.keyHash,
    agent.keyHash,
  );
  w.A = { files, agent, gas, key, dir: agentDir, line: printed.out.trim() };

  const recipients = `${w.people.x}\n${w.people.y}`;
  const baseForm = {
    recipients,
    perPayment: "5",
    total: "12",
    agentKey: w.A.line,
  };
  const inputs = await grantInputs(w);
  note(
    `what the founder may give: the wallet holds ${usd(inputs.held)}, ${usd(inputs.freeToday)} is free in today's allowance, ${usd(inputs.committed)} is promised: at most ${usd(inputs.ceiling)}`,
  );
  const gasPayerNonce = await w.rpc("eth_getTransactionCount", [
    w.keys["gas-payer"].address,
    "latest",
  ]);
  const stateBefore = await readAccount(w.read, w.F.account);
  const tooBig = await planForm(
    w,
    { ...baseForm, total: exactDollars(inputs.ceiling + 1n) },
    { grantId: grantIdOf("loop-too-big"), inputs },
  );
  check(
    "a grant one unit above the ceiling is refused by planGrant",
    tooBig.plan.ok,
    false,
  );
  check(
    "... for its total, in plain words",
    tooBig.plan.problems.find((p) => p.field === "total")?.words,
    GRANT_WORDS.overCeiling(inputs.ceiling),
  );
  check("... nothing was built to sign", tooBig.params, null);
  const atCeiling = await planForm(
    w,
    { ...baseForm, perPayment: "5", total: exactDollars(inputs.ceiling) },
    { grantId: grantIdOf("loop-at-ceiling"), inputs },
  );
  check("a grant of exactly the ceiling is accepted", atCeiling.plan.ok, true);
  check(
    "nothing was sent or signed for either: the gas payer's nonce and the owner's nonce did not move",
    `${await w.rpc("eth_getTransactionCount", [w.keys["gas-payer"].address, "latest"])}|${(await readAccount(w.read, w.F.account)).ownerNonce}`,
    `${gasPayerNonce}|${stateBefore.ownerNonce}`,
  );

  const grantId = grantIdOf("loop-grant-1");
  const first = await planForm(w, baseForm, { grantId, inputs });
  check("the grant the founder asked for is accepted", first.plan.ok, true);
  say(`         summary shown before signing: ${first.plan.summary}`);
  await checkThrows(
    "a grant signed with the recovery key is refused before any call is built",
    () =>
      planGrantStep(
        stepInput(
          w,
          { ...first.params, grantId: grantIdOf("loop-wrong-key") },
          first.now,
          signerOf(w.F.recovery),
        ),
      ),
    (e) => e instanceof StepRefused,
  );
  const plan = await planGrantStep(stepInput(w, first.params, first.now));
  check(
    "planGrantStep returns two calls: save the agent's key, then the grant",
    plan.calls.length,
    2,
  );
  await w.send(w.keys["gas-payer"], plan.calls, "give the first grant");
  const grant = await readGrant(w.read, w.F.account, grantId);
  check(
    "the grant is on the chain, for the agent's key",
    grant.operatorKeyHash,
    agent.keyHash,
  );
  check("... in the play dollar", grant.token, w.pot.dollar);
  check("... for these two recipients, in order", grant.recipients, [
    w.people.x,
    w.people.y,
  ]);
  check("... at most $5 for one payment", grant.maxPerPayment, 5n * DOLLAR);
  check("... $12 in all", grant.totalAllowance, 12n * DOLLAR);
  check(
    "... nothing spent yet, and live",
    `${grant.spent}|${grant.live}`,
    "0|true",
  );
  check(
    "... ending when the founder said",
    grant.validUntil,
    first.params.validUntil,
  );
  checkThat(
    "the agent's key is saved in the registry",
    (await isRegistered(w.read, w.parts.registry, agent.keyHash)) === true,
  );
  const repeat = await planGrantStep(stepInput(w, first.params, first.now));
  check(
    "pressing the same step again returns no calls",
    repeat.calls.length,
    0,
  );
  w.G = { g1: { id: grantId, name: "loop-grant-1", params: first.params } };
  w.agentBase = (grant, rpcUrl = w.rpcUrl) => [
    "--deployments",
    join(w.stateDir, "pq-deployment.json"),
    "--rpc",
    rpcUrl,
    "--account",
    w.F.account,
    "--grant",
    grant,
    "--key",
    w.A.files.key,
    "--gas-key-file",
    w.A.files.gas,
    "--state-dir",
    w.A.dir,
  ];
  w.grantInputs = () => grantInputs(w);
  w.planForm = (form, opts) => planForm(w, form, opts);
  w.grantList = () => grantList(w);
  w.baseForm = baseForm;
}
