// The logic of scripts/pq-agent.mjs: what an agent does with the grant its founder gave it. Every rule comes from the shared
// package (`packages/creaton-core/src/pq`): the checks of the network's code (`checkPinnedCode`), what a payment would be
// refused for (`payRefusal`), the signed message (`authorize`), the call (`payCall`) and the words. This file only puts them
// in order and carries the payment out.
//
// A payment goes: refuse key files others can read (when the settings are read), check the network is the one named and its
// code is the pinned code, check the clocks, take the one payment lock, read the grant and the wallet fresh, ask the shared
// rules, and only when they allow it sign (nothing is signed before), send from the gas key, wait for the receipt within a
// bound, and read the payment back from the receipt's own log. A payment that was sent but has no receipt in time keeps its
// lock until it lands or its time runs out, so a retry cannot pay twice.
//
// Everything that touches the world is injected (`ctx`): `rpc`, `now` (milliseconds), `sleep`, `run` (the buzz command),
// `env`. A command gives `{code, output}`: the exit code, and an object the entry prints as one line of JSON.
import { mkdirSync } from "node:fs";

import {
  AGENT_WORDS,
  reasonOf,
  refusalSentence,
} from "../packages/creaton-core/src/pq/agent-words.ts";
import { formatAgentKey } from "../packages/creaton-core/src/pq/agent-key.ts";
import { authorize } from "../packages/creaton-core/src/pq/authorization.ts";
import {
  grantStatus,
  grantStatusWords,
  payableNow,
  payRefusal,
} from "../packages/creaton-core/src/pq/pay-rules.ts";
import {
  payCall,
  pqRefusal,
} from "../packages/creaton-core/src/pq/pq-calls.ts";
import {
  decodePqLog,
  PQ_TOPICS,
} from "../packages/creaton-core/src/pq/pq-logs.ts";
import {
  checkAccountCode,
  checkPinnedCode,
  readAccount,
  readBalance,
  readGrant,
} from "../packages/creaton-core/src/pq/pq-reads.ts";
import {
  exactDollars,
  PINS_REFUSED_WORDS,
  utcTimeText,
} from "../packages/creaton-core/src/pq/pq-words.ts";
import {
  failureText,
  makeSender,
  NotEnoughCoin,
  Refused,
  RpcError,
  SendFailed,
} from "./chain-rpc.mjs";
import { askFounder } from "./pq-agent-ask.mjs";
import { PaymentOnItsWay, takePayLock } from "./pq-agent-state.mjs";

/** The most the clocks of this computer and the network may be apart, in seconds. */
export const MAX_CLOCK_SKEW = 300;
/** How long a signed payment can be accepted, in seconds. */
export const PAYMENT_SECONDS = 120;

/** A command that ends here, with its exit code and what it prints. */
class Stop extends Error {
  constructor(code, output) {
    super("stop");
    this.code = code;
    this.output = output;
  }
}

const stop = (code, words, more = {}) =>
  new Stop(code, { ok: false, ...more, words });

const dollarsOf = (raw) => exactDollars(raw);
const secondsNow = (ctx) => Math.floor(ctx.now() / 1000);

/** The two reads of the shared package, over the node. */
function chainOf(rpc) {
  return {
    read: (to, data) => rpc("eth_call", [{ to, data }, "latest"]),
    readCode: (address) => rpc("eth_getCode", [address, "latest"]),
  };
}

/** The name of the error a refused call carries: one of the account's own, or "refused". */
export function pqRefusalName(error) {
  const data = typeof error?.data === "string" ? error.data : error?.data?.data;
  return pqRefusal(data)?.name ?? "refused";
}

/** Run `step`; a failure that is not already a `Stop` (the network could not be read) stops with `unreadable`. */
async function reading(step) {
  try {
    return await step();
  } catch (error) {
    if (error instanceof Stop) throw error;
    throw stop(1, AGENT_WORDS.unreadable);
  }
}

/**
 * The checks every command makes before it believes the network: the node is on the chain the settings name (the chain
 * is never taken from the node), the factory and everything it names is the pinned code, and the account is a clone of
 * the pinned implementation made by that factory. Gives the contracts, or stops with the plain sentence. Nothing is
 * signed or sent here.
 */
async function checkNetwork(ctx) {
  const { config, rpc } = ctx;
  const node = await reading(async () =>
    Number(BigInt(await rpc("eth_chainId"))),
  );
  if (node !== config.network.chainId)
    throw stop(4, AGENT_WORDS.chainMismatch(config.network.chainId, node));
  const chain = chainOf(rpc);
  // `ctx.pins` is for tests, which give the network code the real check cannot know; the program never sets it
  const pins = ctx.pins ?? { checkPinnedCode, checkAccountCode };
  const pinned = await pins.checkPinnedCode(chain, config.network.factory);
  if (!pinned.ok)
    throw stop(pinned.reason === "unreadable" ? 1 : 4, pinned.words);
  const account = await pins.checkAccountCode(
    chain.readCode,
    config.account,
    pinned.parts,
  );
  if (!account.ok) throw stop(4, account.words);
  const state = await reading(() => readAccount(chain.read, config.account));
  if (state.factory !== config.network.factory)
    throw stop(4, PINS_REFUSED_WORDS.notAWallet);
  return { chain, parts: pinned.parts, account: state };
}

/**
 * This computer's clock against the network's: more than `MAX_CLOCK_SKEW` seconds apart stops with a sentence. Gives the
 * network's time (the latest block's, or the next block's on an idle network), which a payment's deadline is counted from
 * when it is the later of the two clocks, so a network a few minutes ahead does not make a payment out of time on arrival.
 */
async function checkClock(ctx) {
  const at = async (tag) => {
    const block = await ctx.rpc("eth_getBlockByNumber", [tag, false]);
    return block?.timestamp === undefined
      ? null
      : Number(BigInt(block.timestamp));
  };
  const apart = (chainTime) => Math.abs(chainTime - secondsNow(ctx));
  const latest = await reading(() => at("latest"));
  if (latest === null) throw stop(1, AGENT_WORDS.unreadable);
  if (apart(latest) <= MAX_CLOCK_SKEW) return latest;
  // a network that is idle has an old last block, and its next block will carry this moment: ask for that one too
  let next = null;
  try {
    next = await at("pending");
  } catch {
    next = null;
  }
  if (next !== null && apart(next) <= MAX_CLOCK_SKEW) return next;
  throw stop(4, AGENT_WORDS.clockApart(apart(next ?? latest)));
}

/** The grant of the settings as the shared rules read it, with the account's epoch now. */
function payGrantOf(grant, account) {
  return {
    recipients: grant.recipients,
    maxPerPayment: grant.maxPerPayment,
    totalAllowance: grant.totalAllowance,
    spent: grant.spent,
    epoch: grant.epoch,
    revoked: grant.revoked,
    validAfter: grant.validAfter,
    validUntil: grant.validUntil,
    accountEpoch: account.epoch,
  };
}

const numbers = (name, raw) => ({
  [name]: raw.toString(),
  [`${name}Dollars`]: dollarsOf(raw),
});

// --- status ---------------------------------------------------------------------------------------------------------

/**
 * What this agent may still pay: the grant as the account keeps it, the wallet's money, and a sentence. Read only: no gas
 * key, no lock, nothing signed. A grant that is not there, or was made for another key, is said in words.
 */
export async function statusCommand(ctx) {
  try {
    const { config } = ctx;
    const { chain, account } = await checkNetwork(ctx);
    const grant = await reading(() =>
      readGrant(chain.read, config.account, config.grantId),
    );
    if (grant === null)
      return {
        code: 0,
        output: {
          ok: true,
          grant: null,
          words: `${refusalSentence("GrantNotLive")} There is no grant with this name or number in this wallet.`,
        },
      };
    const balance = await reading(() =>
      readBalance(chain.read, grant.token, config.account),
    );
    const now = secondsNow(ctx);
    const status = grantStatus(grant, now, account.epoch);
    const mine = grant.operatorKeyHash === config.agent.keyHash;
    const may = mine
      ? payableNow(payGrantOf(grant, account), now, balance)
      : 0n;
    const words = !mine
      ? AGENT_WORDS.wrongKey
      : status === "live"
        ? `${grantStatusWords(status)}. You may pay at most $${dollarsOf(grant.maxPerPayment)} each time and $${dollarsOf(grant.remaining)} more in all, only to the listed addresses, until ${utcTimeText(grant.validUntil)}. The wallet holds $${dollarsOf(balance)}.`
        : `${grantStatusWords(status)}. ${status === "not-started" ? `It starts ${utcTimeText(grant.validAfter)}.` : "Ask the founder for a new grant."} The wallet holds $${dollarsOf(balance)}.`;
    return {
      code: 0,
      output: {
        ok: true,
        forThisKey: mine,
        grant: {
          id: grant.grantId,
          status,
          statusWords: grantStatusWords(status),
          recipients: grant.recipients,
          ...numbers("perPayment", grant.maxPerPayment),
          ...numbers("total", grant.totalAllowance),
          ...numbers("spent", grant.spent),
          ...numbers("remaining", grant.remaining),
          from: grant.validAfter,
          until: grant.validUntil,
          untilText: utcTimeText(grant.validUntil),
        },
        ...numbers("canPayNow", may),
        ...numbers("walletHolds", balance),
        words,
      },
    };
  } catch (error) {
    if (error instanceof Stop)
      return { code: error.code, output: error.output };
    throw error;
  }
}

// --- pay ------------------------------------------------------------------------------------------------------------

/** The payment the receipt's own Paid log shows, or null when the log has none for this account. */
function paidIn(receipt, account) {
  for (const log of receipt?.logs ?? []) {
    if ((log.address ?? "").toLowerCase() !== account) continue;
    if ((log.topics?.[0] ?? "").toLowerCase() !== PQ_TOPICS.paid) continue;
    const event = decodePqLog({
      ...log,
      blockNumber: log.blockNumber ?? receipt.blockNumber,
    });
    if (event.kind === "paid") return event;
  }
  return null;
}

/** What is printed for a payment the rules refused: the stable reason, the sentence, and what became of the request. */
async function refusedOutput(ctx, grantId, reason, words) {
  const { config } = ctx;
  const base = { ok: false, refused: true, reason, words, grant: grantId };
  if (!config.channel && !config.ask)
    return { code: 3, output: { ...base, requested: false } };
  const asked = await askFounder(
    config,
    { to: config.to, amount: config.amount, words, grantId },
    { now: () => secondsNow(ctx), run: ctx.run, env: ctx.env },
  );
  if (asked.askFailed)
    return {
      code: 5,
      output: { ...base, requested: false, askFailed: asked.askFailed },
    };
  return { code: 3, output: { ...base, ...asked } };
}

/**
 * Pay `config.amount` dollars to `config.to` under the grant, in the order written at the top of this file. Exit codes:
 * 0 paid; 1 failed; 2 a payment is still on its way (this one, or an earlier one); 3 the grant refuses it; 4 a setting or
 * a safety check stopped it before anything was signed; 5 refused and the founder could not be asked.
 */
export async function payCommand(ctx) {
  const { config, rpc } = ctx;
  let lock = null;
  let keepLock = false;
  let sending = false;
  try {
    const { chain, account } = await checkNetwork(ctx);
    const chainTime = await checkClock(ctx);
    const gasHeld = await reading(async () =>
      BigInt(await rpc("eth_getBalance", [config.gas.address, "latest"])),
    );
    if (gasHeld === 0n) throw stop(4, AGENT_WORDS.gasEmpty(config.gas.address));

    mkdirSync(config.stateDir, { recursive: true, mode: 0o700 });
    try {
      lock = await takePayLock(config.stateDir, {
        now: () => secondsNow(ctx),
        pid: ctx.pid,
        alive: ctx.alive,
        skewSeconds: MAX_CLOCK_SKEW,
        receiptOf: async (tx) => {
          try {
            return (await rpc("eth_getTransactionReceipt", [tx])) ?? null;
          } catch {
            return null; // not known to have landed: the earlier payment still holds this one back
          }
        },
      });
    } catch (error) {
      if (!(error instanceof PaymentOnItsWay)) throw error;
      throw stop(2, AGENT_WORDS.onItsWay, {
        pending: true,
        tx: error.record.tx ?? null,
      });
    }

    // fresh: the grant and the wallet as the account has them now
    const grant = await reading(() =>
      readGrant(chain.read, config.account, config.grantId),
    );
    const balance =
      grant === null
        ? 0n
        : await reading(() =>
            readBalance(chain.read, grant.token, config.account),
          );
    if (grant !== null && grant.operatorKeyHash !== config.agent.keyHash)
      throw stop(4, AGENT_WORDS.wrongKey);
    const now = secondsNow(ctx);
    const deadline = Math.max(now, chainTime) + PAYMENT_SECONDS;
    const ask = { to: config.to, amount: config.amount };
    const refusal = payRefusal(
      grant === null ? null : payGrantOf(grant, account),
      ask,
      now,
      balance,
      deadline,
    );
    if (refusal !== null)
      return await refusedOutput(
        ctx,
        config.grantId,
        reasonOf(refusal.code),
        refusal.words,
      );

    // nothing was signed until here
    const auth = authorize(
      config.agent.seed,
      {
        chainId: config.network.chainId,
        account: config.account,
        epoch: account.epoch,
      },
      "pay",
      grant.nonce,
      {
        grantId: config.grantId,
        token: grant.token,
        to: config.to,
        amount: config.amount,
        deadline,
      },
    );
    const call = payCall(config.account, auth);
    lock.sign(deadline);

    const every = ctx.receiptEveryMs ?? 1000;
    const send = makeSender({
      rpc: async (method, params) => {
        if (method !== "eth_sendRawTransaction") return rpc(method, params);
        try {
          const hash = await rpc(method, params);
          sending = true;
          return hash;
        } catch (error) {
          // The node answering "no" means nothing was sent. A timeout or a dropped connection could have come after the node
          // took it, so a payment may be out and the lock must stay.
          if (!(error instanceof RpcError)) sending = true;
          throw error;
        }
      },
      checkCoin: true,
      key: config.gas.key,
      from: config.gas.address,
      chainId: config.network.chainId,
      refusalName: pqRefusalName,
      receiptTries: Math.max(
        1,
        Math.ceil((config.receiptSeconds * 1000) / every),
      ),
      receiptEveryMs: every,
      sleep: ctx.sleep,
    });
    let tx;
    try {
      tx = await send(call, "The payment");
    } catch (error) {
      if (error instanceof Refused) {
        // refused by the network's own check before anything was sent: the account's rules, said as the rules say them
        const name = error.refusal ?? "refused";
        const reason = reasonOf(name);
        if (reason === "refused" || reason === "payment-expired")
          return {
            code: 1,
            output: {
              ok: false,
              refused: false,
              reason,
              words: refusalSentence(name),
            },
          };
        return await refusedOutput(
          ctx,
          config.grantId,
          reason,
          refusalSentence(name),
        );
      }
      if (error instanceof NotEnoughCoin)
        return {
          code: 1,
          output: {
            ok: false,
            refused: false,
            words: AGENT_WORDS.gasLow(config.gas.address),
          },
        };
      if (error instanceof RpcError && !sending)
        // the node answered no to the signed transaction: nothing is out, so the next payment is not held back
        return {
          code: 1,
          output: {
            ok: false,
            refused: false,
            words: AGENT_WORDS.notSent(failureText(error).slice(0, 200)),
          },
        };
      if (error instanceof SendFailed && error.pending) {
        keepLock = true;
        if (error.hash) lock.sent(error.hash);
        throw stop(2, AGENT_WORDS.pending(error.hash), {
          pending: true,
          tx: error.hash,
        });
      }
      if (error instanceof SendFailed)
        throw stop(1, AGENT_WORDS.failedOnChain(error.hash ?? "unknown"), {
          tx: error.hash,
        });
      throw error;
    }
    lock.sent(tx);
    const receipt = await rpc("eth_getTransactionReceipt", [tx]);
    const paid = receipt ? paidIn(receipt, config.account) : null;
    if (!receipt) {
      keepLock = true;
      throw stop(2, AGENT_WORDS.pending(tx), { pending: true, tx });
    }
    if (
      !paid ||
      paid.grantId !== config.grantId ||
      paid.to !== config.to ||
      paid.amount !== config.amount ||
      paid.nonce !== grant.nonce
    )
      throw stop(1, AGENT_WORDS.recordMismatch, { tx });
    const remaining = grant.totalAllowance - paid.spent;
    return {
      code: 0,
      output: {
        ok: true,
        tx,
        to: config.to,
        ...numbers("amount", config.amount),
        ...numbers("spent", paid.spent),
        ...numbers("remaining", remaining),
        words: `Paid $${dollarsOf(config.amount)} to ${config.to}. $${dollarsOf(remaining)} is left of this grant.`,
      },
    };
  } catch (error) {
    if (error instanceof Stop)
      return { code: error.code, output: error.output };
    // anything else: once a transaction may have been sent the lock stays, so a retry cannot pay twice
    if (sending) keepLock = true;
    return {
      code: 1,
      output: {
        ok: false,
        refused: false,
        words: sending ? AGENT_WORDS.unexpected : AGENT_WORDS.unreadable,
        detail: failureText(error).slice(0, 300),
      },
    };
  } finally {
    if (lock && !keepLock) lock.release();
  }
}

/** The public key line for the founder, from the key file's public key. */
export const pubkeyLine = (config) => formatAgentKey(config.agent.publicKey);
