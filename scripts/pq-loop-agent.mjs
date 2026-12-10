// The middle of scripts/pq-loop.mjs: the agent, the real program (scripts/pq-agent.mjs), paying inside its grant and being
// refused outside it, first by the program before it signs and then, on purpose, by the chain itself; a request to the
// founder; a grant that ends; a grant taken back, and every grant taken back at once.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { requestText } from "../packages/creaton-core/src/pq/agent-words.ts";
import { authorize } from "../packages/creaton-core/src/pq/authorization.ts";
import { committedOf } from "../packages/creaton-core/src/pq/funding.ts";
import { payRefusal } from "../packages/creaton-core/src/pq/pay-rules.ts";
import { PAY_WORDS } from "../packages/creaton-core/src/pq/pq-words.ts";
import { payCall } from "../packages/creaton-core/src/pq/pq-calls.ts";
import {
  paymentsOf,
  readPqLog,
} from "../packages/creaton-core/src/pq/pq-logs.ts";
import {
  readAccount,
  readBalance,
  readGrant,
} from "../packages/creaton-core/src/pq/pq-reads.ts";
import {
  planRevoke,
  planRevokeAll,
} from "../packages/creaton-core/src/pq/steps.ts";
import {
  check,
  checkThat,
  note,
  runAgent,
  signerOf,
  step,
  usd,
} from "./pq-loop-kit.mjs";
import { giveGrant } from "./pq-loop-money.mjs";

const DOLLAR = 1_000_000n;
const CHANNEL = "11111111-2222-3333-4444-555555555555";

/** Run the program: `pay` or `status` under `grant` (a name), with the chain's clock offset so its own clock check passes. */
async function agent(
  w,
  command,
  grant,
  extra = [],
  { shim = true, timeoutMs = 120_000 } = {},
) {
  const clockOffsetMs = shim ? await w.refreshOffset() : null;
  return runAgent([command, ...extra, ...w.agentBase(grant)], {
    clockOffsetMs,
    timeoutMs,
  });
}
const pay = (w, grant, to, amount, extra = [], opts = {}) =>
  agent(w, "pay", grant, ["--to", to, "--amount", amount, ...extra], opts);

/** What a payment must leave alone when it is refused: every balance, the grant's spent and nonce, the epoch. */
function viewOf(w, grantId) {
  return async () => {
    const g = await readGrant(w.read, w.F.account, grantId);
    const d = (who) => readBalance(w.read, w.pot.dollar, who);
    return {
      wallet: await d(w.F.account),
      x: await d(w.people.x),
      y: await d(w.people.y),
      outsider: await d(w.people.outsider),
      spent: g.spent,
      nonce: g.nonce,
      epoch: (await readAccount(w.read, w.F.account)).epoch,
    };
  };
}

/** The node's own counts: the gas key's transactions sent, and the chain's block number. A refused payment moves neither. */
async function nodeCounts(w) {
  return {
    sent: await w.rpc("eth_getTransactionCount", [w.A.gas.address, "latest"]),
    block: await w.rpc("eth_blockNumber"),
  };
}

/** The grant as the program's rules read it, and what they say about a payment, from fresh reads (the driver's own copy). */
async function expectedRefusal(w, grantId, to, amount) {
  const grant = await readGrant(w.read, w.F.account, grantId);
  const account = await readAccount(w.read, w.F.account);
  const balance = await readBalance(w.read, w.pot.dollar, w.F.account);
  const now = await w.now();
  return payRefusal(
    grant === null
      ? null
      : {
          recipients: grant.recipients,
          maxPerPayment: grant.maxPerPayment,
          totalAllowance: grant.totalAllowance,
          spent: grant.spent,
          epoch: grant.epoch,
          revoked: grant.revoked,
          validAfter: grant.validAfter,
          validUntil: grant.validUntil,
          accountEpoch: account.epoch,
        },
    { to, amount },
    now,
    balance,
    now + 120,
  );
}

/** A payment the agent's key signs and the driver sends itself, without the program's checks: the chain alone decides. */
async function handMadePay(w, grantId, to, amount) {
  const grant = await readGrant(w.read, w.F.account, grantId);
  const account = await readAccount(w.read, w.F.account);
  const now = await w.now();
  const auth = authorize(
    w.A.agent.seed,
    { chainId: w.chainId, account: w.F.account, epoch: account.epoch },
    "pay",
    grant.nonce,
    { grantId, token: grant.token, to, amount, deadline: now + 300 },
  );
  return payCall(w.F.account, auth);
}

/**
 * The program refuses `amount` to `to` under `grant` before it signs: exit 3, its reason, the sentence the shared rules give
 * for these figures, and nothing sent (the node's counts and every balance as they were). Then the same payment is made by
 * hand, signed by core and sent by the driver, and the chain refuses it by name with nothing moved.
 */
async function refusedBoth(w, grant, to, amount, reason, chainName, label) {
  const view = viewOf(w, grant.id);
  const before = { counts: await nodeCounts(w), view: await view() };
  const wanted = await expectedRefusal(w, grant.id, to, amount);
  check(`${label}: the shared rule's own verdict`, wanted?.code, chainName);
  const r = await pay(w, grant.name, to, String(amount / DOLLAR));
  check(`${label}: the program exits 3`, r.code, 3);
  check(`${label}: its reason`, r.json?.reason, reason);
  check(
    `${label}: its sentence is the shared rule's, with the figures`,
    r.json?.words,
    wanted.words,
  );
  check(
    `${label}: it sent no transaction and mined nothing`,
    await nodeCounts(w),
    before.counts,
  );
  check(
    `${label}: no balance and no grant figure moved`,
    await view(),
    before.view,
  );
  await w.mustRevert(
    w.keys["gas-payer"],
    await handMadePay(w, grant.id, to, amount),
    chainName,
    `${label}, signed and sent by hand`,
    view,
  );
}

export async function stepAgentPays(w) {
  const g1 = w.G.g1;
  const view = viewOf(w, g1.id);
  step(
    "the agent pays inside its grant with the real program; then three payments outside it are refused, by the program and by the chain",
  );
  const st = await agent(w, "status", g1.name);
  check("status exits 0", st.code, 0);
  check(
    "status: this key's grant is live",
    `${st.json?.forThisKey}|${st.json?.grant?.status}`,
    "true|live",
  );
  check(
    "status: $5 each time, $12 in all, $0 spent",
    `${st.json?.grant?.perPaymentDollars}|${st.json?.grant?.totalDollars}|${st.json?.grant?.spentDollars}`,
    "5|12|0",
  );

  const paid = async (to, label, spentNow) => {
    const before = await view();
    const r = await pay(w, g1.name, to, "5");
    check(`${label}: the program exits 0`, r.code, 0);
    check(`${label}: it says it paid`, r.json?.ok, true);
    const after = await view();
    const key = to === w.people.x ? "x" : "y";
    check(
      `${label}: the recipient's balance rose by $5`,
      after[key] - before[key],
      5n * DOLLAR,
    );
    check(
      `${label}: the wallet's balance fell by $5`,
      before.wallet - after.wallet,
      5n * DOLLAR,
    );
    check(
      `${label}: the grant's spent is ${usd(spentNow)} and its nonce moved on`,
      `${after.spent}|${after.nonce - before.nonce}`,
      `${spentNow}|1`,
    );
    check(
      `${label}: the program's own figures match the chain's`,
      `${r.json?.spent}|${r.json?.remaining}`,
      `${spentNow}|${12n * DOLLAR - spentNow}`,
    );
    const look = await readPqLog({
      logs: w.logs,
      account: w.F.account,
      fromBlock: w.network.fromBlock,
    });
    const last = paymentsOf(look.events).at(-1);
    check(
      `${label}: the Paid log, read back, shows the same payment`,
      `${last.grantId}|${last.to}|${last.amount}|${last.spent}`,
      `${g1.id}|${to}|${5n * DOLLAR}|${spentNow}`,
    );
    const receipt = await w.rpc("eth_getTransactionReceipt", [r.json.tx]);
    note(
      `${label}: ${r.json.tx} used ${Number(BigInt(receipt.gasUsed)).toLocaleString("en-US")} gas`,
    );
    const used = Number(BigInt(receipt.gasUsed));
    if (!w.gas.has("pay")) w.gas.set("pay", []);
    w.gas.get("pay").push(used);
  };
  await paid(
    w.people.x,
    "first payment, $5 to the first recipient",
    5n * DOLLAR,
  );
  await paid(w.people.y, "second payment, $5 to the second", 10n * DOLLAR);
  const after = await agent(w, "status", g1.name);
  check(
    "status now: $10 spent, $2 left, and it may pay $2 now",
    `${after.json?.grant?.spentDollars}|${after.json?.grant?.remainingDollars}|${after.json?.canPayNowDollars}`,
    "10|2|2",
  );

  await refusedBoth(
    w,
    g1,
    w.people.x,
    5n * DOLLAR,
    "over-allowance",
    "OverAllowance",
    "$5 more, with $2 left",
  );
  await refusedBoth(
    w,
    g1,
    w.people.x,
    6n * DOLLAR,
    "over-payment-limit",
    "OverPaymentLimit",
    "$6, above the $5 for one payment",
  );
  await refusedBoth(
    w,
    g1,
    w.people.outsider,
    1n * DOLLAR,
    "recipient-not-allowed",
    "NotRecipient",
    "$1 to an address that is not on the list",
  );
}

export async function stepRequests(w) {
  step(
    "a payment the grant refuses becomes a request to the founder in the project's channel (a message, sent with the buzz command)",
  );
  const dir = join(w.stateDir, "fake");
  const log = join(dir, "buzz-calls.log");
  const good = join(dir, "buzz");
  const broken = join(dir, "buzz-broken");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const script = (target) =>
    `#!${process.execPath}\nrequire("node:fs").appendFileSync(${JSON.stringify(target)}, JSON.stringify(process.argv.slice(2)) + "\\n");\n`;
  writeFileSync(good, script(log));
  chmodSync(good, 0o755);
  writeFileSync(broken, script(join(dir, "no-such-folder", "log")));
  chmodSync(broken, 0o755);
  const g1 = w.G.g1;
  const calls = () =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : [];
  const view = viewOf(w, g1.id);
  const before = { counts: await nodeCounts(w), view: await view() };
  const wanted = await expectedRefusal(w, g1.id, w.people.x, 6n * DOLLAR);

  const first = await pay(w, g1.name, w.people.x, "6", [
    "--channel",
    CHANNEL,
    "--buzz",
    good,
  ]);
  check("a refused $6 with a channel: the program exits 3", first.code, 3);
  check("... and says the founder was asked", first.json?.requested, true);
  check("exactly one message was posted", calls().length, 1);
  const [args] = calls();
  check(
    "it was posted as `buzz messages send --channel <the channel> --content <text>`",
    args.slice(0, 4),
    ["messages", "send", "--channel", CHANNEL],
  );
  check(
    "the text is the shared request text for this payment",
    args[5],
    requestText({
      to: w.people.x,
      amount: 6n * DOLLAR,
      words: wanted.words,
      grantId: g1.id,
    }),
  );
  check(
    "its first line is fixed",
    args[5].split("\n")[0],
    `Payment request: $6 to ${w.people.x}`,
  );
  const again = await pay(w, g1.name, w.people.x, "6", [
    "--channel",
    CHANNEL,
    "--buzz",
    good,
  ]);
  check(
    "the same request again, within ten minutes: exit 3, nothing new posted",
    `${again.code}|${again.json?.requested}|${again.json?.asked}|${calls().length}`,
    "3|false|true|1",
  );
  const lost = await pay(w, g1.name, w.people.x, "7", [
    "--channel",
    CHANNEL,
    "--buzz",
    broken,
  ]);
  check(
    "a buzz command that cannot write: exit 5, and it does not say the founder was asked",
    `${lost.code}|${lost.json?.requested}`,
    "5|false",
  );
  checkThat(
    "... and says why, in words",
    typeof lost.json?.askFailed === "string" && lost.json.askFailed.length > 0,
    lost.json?.askFailed,
  );
  const noChannel = await pay(w, g1.name, w.people.x, "6", [
    "--ask",
    "--buzz",
    good,
  ]);
  check(
    "a refusal that must be asked, with no channel named: exit 5",
    noChannel.code,
    5,
  );
  check("no message was posted for it", calls().length, 1);
  check(
    "none of these sent a transaction or moved a balance",
    { counts: await nodeCounts(w), view: await view() },
    before,
  );
}

export async function stepExpiry(w) {
  const g1 = w.G.g1;
  step(
    "the grant's end passes: the program says so, and the chain refuses a payment signed by hand",
  );
  const until = g1.params.validUntil;
  await w.moveClock(until - (await w.now()) + 10);
  check("the chain is past the grant's end", (await w.now()) > until, true);
  const before = await nodeCounts(w);
  const far = await pay(w, g1.name, w.people.x, "1", [], { shim: false });
  check(
    "the program, run with its own computer's clock, refuses a network whose clock is hours ahead: exit 4",
    far.code,
    4,
  );
  checkThat(
    "... in words about the two clocks",
    /clock/.test(far.json?.words ?? ""),
    far.json?.words,
  );
  check("... and sent nothing", await nodeCounts(w), before);

  const view = viewOf(w, g1.id);
  const was = await view();
  const wanted = await expectedRefusal(w, g1.id, w.people.x, 1n * DOLLAR);
  const r = await pay(w, g1.name, w.people.x, "1");
  check(
    "with the clock the loop moved, the program refuses: exit 3",
    r.code,
    3,
  );
  check("... because the grant ended", r.json?.reason, "grant-not-usable");
  check(
    "... in the shared rule's sentence for this end time",
    r.json?.words,
    PAY_WORDS.ended(until),
  );
  check(
    "... which is what the rules say",
    wanted.words,
    PAY_WORDS.ended(until),
  );
  check(
    "... and nothing moved",
    { counts: await nodeCounts(w), view: await view() },
    { counts: before, view: was },
  );
  const status = await agent(w, "status", g1.name);
  check("status says it ended", status.json?.grant?.status, "ended");
  await w.mustRevert(
    w.keys["gas-payer"],
    await handMadePay(w, g1.id, w.people.x, 1n * DOLLAR),
    "GrantNotLive",
    "a payment after the end, signed and sent by hand",
    view,
  );
}

export async function stepRevoke(w) {
  step(
    "a second grant is taken back with one press, then a third and every other with revoke-all",
  );
  const signer = signerOf(w.F.owner);
  const planFor = async () => ({
    chain: w.chain,
    chainId: w.chainId,
    account: w.F.account,
    signer,
    now: await w.now(),
  });
  const g2 = await giveGrant(w, "loop-grant-2", {
    recipients: w.people.x,
    perPayment: "4",
    total: "8",
  });
  w.G.g2 = g2;
  const view2 = viewOf(w, g2.id);
  const r = await pay(w, g2.name, w.people.x, "4");
  check("the second grant pays $4: exit 0", r.code, 0);
  check("... its spent is $4", (await view2()).spent, 4n * DOLLAR);

  const plan = await planRevoke({ ...(await planFor()), grantId: g2.id });
  check("planRevoke returns one call", plan.calls.length, 1);
  await w.send(w.keys["gas-payer"], plan.calls, "take the second grant back");
  check(
    "the chain says the grant is taken back",
    (await readGrant(w.read, w.F.account, g2.id)).revoked,
    true,
  );
  checkThat(
    "planRevoke confirms it from the chain",
    (await plan.confirm(w.chain)) === true,
  );
  const again = await planRevoke({ ...(await planFor()), grantId: g2.id });
  check("pressing it again returns no calls", again.calls.length, 0);
  const was = await view2();
  const counts = await nodeCounts(w);
  const refused = await pay(w, g2.name, w.people.x, "1");
  check("the program's next payment is refused: exit 3", refused.code, 3);
  check(
    "... because the grant was taken back, in the shared sentence",
    refused.json?.words,
    PAY_WORDS.revoked,
  );
  check(
    "... and nothing moved",
    { counts: await nodeCounts(w), view: await view2() },
    { counts, view: was },
  );
  await w.mustRevert(
    w.keys["gas-payer"],
    await handMadePay(w, g2.id, w.people.x, 1n * DOLLAR),
    "GrantNotLive",
    "a payment under the taken-back grant, by hand",
    view2,
  );

  const g3 = await giveGrant(w, "loop-grant-3", {
    recipients: `${w.people.x}\n${w.people.y}`,
    perPayment: "3",
    total: "6",
  });
  w.G.g3 = g3;
  const live = await agent(w, "status", g3.name);
  check("the third grant is live", live.json?.grant?.status, "live");
  const epoch = (await readAccount(w.read, w.F.account)).epoch;
  const all = await planRevokeAll({ ...(await planFor()), fromEpoch: epoch });
  check("planRevokeAll returns one call", all.calls.length, 1);
  await w.send(w.keys["gas-payer"], all.calls, "take every grant back");
  check(
    "the account's epoch rose by one",
    (await readAccount(w.read, w.F.account)).epoch,
    epoch + 1,
  );
  const view3 = viewOf(w, g3.id);
  const was3 = await view3();
  const counts3 = await nodeCounts(w);
  const dead = await pay(w, g3.name, w.people.x, "1");
  check(
    "the program's payment under the third grant is refused: exit 3",
    dead.code,
    3,
  );
  check(
    "... because every grant was taken back, in the shared sentence",
    dead.json?.words,
    PAY_WORDS.otherEpoch,
  );
  check(
    "... and nothing moved",
    { counts: await nodeCounts(w), view: await view3() },
    { counts: counts3, view: was3 },
  );
  await w.mustRevert(
    w.keys["gas-payer"],
    await handMadePay(w, g3.id, w.people.x, 1n * DOLLAR),
    "GrantNotLive",
    "a payment under it, by hand",
    view3,
  );
  const second = await planRevokeAll({
    ...(await planFor()),
    fromEpoch: epoch,
  });
  check(
    "pressing revoke-all again with the same starting epoch returns no calls",
    second.calls.length,
    0,
  );
  const list = await w.grantList();
  const status = Object.fromEntries(
    list.rows.map((row) => [row.grant.grantId, row.status]),
  );
  check(
    "the list says the second and third grants are taken back",
    `${status[g2.id]}|${status[g3.id]}`,
    "revoked|revoked",
  );
  check(
    "nothing is promised by any grant any more",
    committedOf(
      list.rows.map((row) => ({
        remaining: row.grant.remaining,
        status: row.status,
      })),
    ),
    0n,
  );
  note(
    `the wallet holds ${usd(await readBalance(w.read, w.pot.dollar, w.F.account))}`,
  );
}
