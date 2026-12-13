// The chain side shared by the programs people run (scripts/storage-node.mjs, scripts/pq-agent.mjs): a JSON-RPC client
// with a deadline per request, and the sender that signs the program's own transactions (node-tx.ts) after trying each
// call first, so a refusal is named. Bounded: every request has a deadline and a receipt is waited for a fixed number of
// times. What a refusal is called is the program's own: it passes `refusalName`.
import { signEip1559 } from "../packages/creaton-core/src/storage/node-tx.ts";

/**
 * The node answered a request with an error (for a call: the call was refused). `data` is the error's data (a revert's
 * encoded reason) and `code` the JSON-RPC error code (3 is a revert on the common nodes; a rate limit or a timeout has its own).
 */
export class RpcError extends Error {
  constructor(message, data, code) {
    super(message);
    this.data = data;
    this.code = code;
  }
}

/**
 * True when `error` is a contract revert (the call ran and the contract said no), not the node failing to answer: the JSON-RPC
 * code 3, or a message that says "execution reverted". A rate limit, a timeout or a node that has no such method is not one.
 */
export function isRevert(error) {
  return (
    error instanceof RpcError &&
    (error.code === 3 || /execution reverted/i.test(error.message))
  );
}

/** A call the chain refuses, named. Nothing was sent. */
export class Refused extends Error {}

/**
 * A transaction that was sent but did not run, or whose receipt never came. `hash` is the last transaction that was sent,
 * and `pending` is true when no receipt came (it may still land) rather than the transaction having failed.
 */
export class SendFailed extends Error {
  constructor(message, { hash = null, pending = false } = {}) {
    super(message);
    this.hash = hash;
    this.pending = pending;
  }
}

/** The sending address holds less of the network's coin than the fees of this transaction can cost. Nothing was sent. */
export class NotEnoughCoin extends Error {
  constructor(message, { held, needed }) {
    super(message);
    this.held = held;
    this.needed = needed;
  }
}

/** A request that failed before any answer, in plain words, with the system's code when there is one. */
export function failureText(error) {
  const detail = error?.cause?.code ?? error?.cause?.message ?? error?.code;
  const message = String(error?.message ?? error);
  return detail && !message.includes(detail)
    ? `${message} (${detail})`
    : message;
}

/** A JSON-RPC client for `url`; each request gives up after `timeoutMs`. */
export function jsonRpc(
  url,
  { fetch = globalThis.fetch, timeoutMs = 30_000 } = {},
) {
  let id = 0;
  return async (method, params = []) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let body;
    try {
      body = await res.json();
    } catch {
      throw new Error(`The chain's node answered ${res.status} with no JSON.`);
    }
    if (body?.error)
      throw new RpcError(
        String(body.error.message ?? "error"),
        body.error.data,
        body.error.code,
      );
    if (!res.ok) throw new Error(`The chain's node answered ${res.status}.`);
    return body.result;
  };
}

/** How long the first wait for a receipt is; it doubles for each check after, up to the sender's `receiptEveryMs`. */
const FIRST_CHECK_MS = 50;

/** A fee raised enough that a node takes the transaction in place of one at `fee`: an eighth more, and one. */
const bumped = (fee) => fee + fee / 8n + 1n;
const larger = (a, b) => (a > b ? a : b);

/** A call the chain refused, as an error that says what it was refused for (`refusal` is the name, for a program to map). */
function refused(what, error, refusalName) {
  const name = refusalName(error);
  return Object.assign(new Refused(`${what} was refused: ${name}`), {
    refusal: name,
  });
}

/**
 * The node's sender: `sendCall(call, what)` tries the call (`eth_call`, a refusal throws `Refused` with its name), then
 * reads the chain id (once), the nonce, the fees (the node's priority fee, plus twice the latest base fee) and the gas
 * (`eth_estimateGas`, with a fifth more), signs with `key`, sends, and waits for the receipt at most `receiptTries` times,
 * `receiptEveryMs` apart (the first few checks sooner: 50 ms, doubling). A receipt with status 0, or none, throws `SendFailed`. Returns the transaction's hash.
 *
 * A transaction never stalls every later one behind its nonce. While a receipt is awaited, every `bumpEvery` tries (at
 * most `maxBumps` times) the same nonce is signed again with both fees an eighth higher, so a base fee that rose past it
 * does not leave it waiting; fees never go past `maxFeeCap` (by default twenty times the first). And the nonce is the
 * next one the chain has mined (`latest`), not the next one waiting: when one of this node's own transactions is still
 * waiting there (one whose receipt never came, before or after a restart), the new call takes its place, priced above it.
 */
export function makeSender({
  rpc,
  key,
  from,
  refusalName = (error) => String(error?.message ?? "refused"),
  chainId: knownChainId = null,
  receiptTries = 120,
  receiptEveryMs = 1000,
  bumpEvery = 30,
  maxBumps = 3,
  maxFeeCap = null,
  /** Check before signing that the sending address holds what the fees can cost (the node's own rule: gas x max fee). */
  checkCoin = false,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  let chainId = knownChainId === null ? null : BigInt(knownChainId);
  /** The fees of the last transaction this sender signed, with its nonce: what a replacement must be priced above. */
  let last = null;
  return async function sendCall(call, what) {
    const tx = {
      from,
      to: call.to,
      data: call.data,
      value: call.value ?? "0x0",
    };
    try {
      await rpc("eth_call", [tx, "latest"]);
    } catch (error) {
      if (error instanceof RpcError) throw refused(what, error, refusalName);
      throw error;
    }
    if (chainId === null) chainId = BigInt(await rpc("eth_chainId"));
    const nonce = BigInt(
      await rpc("eth_getTransactionCount", [from, "latest"]),
    );
    const waiting = BigInt(
      await rpc("eth_getTransactionCount", [from, "pending"]),
    );
    const priority = BigInt(await rpc("eth_maxPriorityFeePerGas"));
    const block = await rpc("eth_getBlockByNumber", ["latest", false]);
    const baseFee = BigInt(block?.baseFeePerGas ?? "0x0");
    let gas;
    try {
      gas = BigInt(await rpc("eth_estimateGas", [tx]));
    } catch (error) {
      if (error instanceof RpcError) throw refused(what, error, refusalName);
      throw error;
    }
    let fees = { priority, max: baseFee * 2n + priority };
    if (waiting > nonce) {
      // One of this node's own is still waiting at `nonce`: this call takes its place, priced above it (above what it
      // is known to have paid, or, after a restart, above what the chain asks now).
      const over =
        last && last.nonce === nonce ? last : { priority, max: fees.max };
      fees = {
        priority: larger(priority, bumped(over.priority)),
        max: larger(fees.max, bumped(over.max)),
      };
    }
    const cap = maxFeeCap ?? fees.max * 20n;
    if (fees.max > cap)
      throw new SendFailed(
        `${what}: the fee it would need is above this node's cap; nothing was sent.`,
      );
    if (checkCoin) {
      const needed = (gas + gas / 5n) * fees.max;
      const held = BigInt(await rpc("eth_getBalance", [from, "latest"]));
      if (held < needed)
        throw new NotEnoughCoin(
          `${what}: the sending address holds less than the fees can cost; nothing was sent.`,
          { held, needed },
        );
    }
    const sign = () =>
      signEip1559(key, {
        chainId,
        nonce,
        maxPriorityFeePerGas: fees.priority,
        maxFeePerGas: fees.max,
        gas: gas + gas / 5n,
        to: call.to,
        value: BigInt(call.value ?? "0x0"),
        data: call.data,
      });
    const hashes = [await rpc("eth_sendRawTransaction", [sign()])];
    last = { nonce, ...fees };
    let bumps = 0;
    for (let i = 0; i < receiptTries; i += 1) {
      for (const hash of hashes) {
        const receipt = await rpc("eth_getTransactionReceipt", [hash]);
        if (!receipt) continue;
        if (receipt.status !== "0x1")
          throw new SendFailed(`${what} was mined but failed (tx ${hash}).`, {
            hash,
          });
        return hash;
      }
      if ((i + 1) % bumpEvery === 0 && bumps < maxBumps) {
        const next = { priority: bumped(fees.priority), max: bumped(fees.max) };
        if (next.max <= cap) {
          bumps += 1;
          fees = next;
          try {
            hashes.push(await rpc("eth_sendRawTransaction", [sign()]));
            last = { nonce, ...fees };
          } catch (error) {
            // the node kept the earlier one (it landed meanwhile, or this is not enough above it): wait for its receipt
            if (!(error instanceof RpcError)) throw error;
          }
        }
      }
      // the first checks come soon: a fast chain has mined it by then, and a node that sends many calls one after another
      // does not wait a whole `receiptEveryMs` for each (250 proofs a period would be four minutes of waiting)
      await sleep(
        Math.min(receiptEveryMs, FIRST_CHECK_MS * 2 ** Math.min(i, 5)),
      );
    }
    throw new SendFailed(
      `${what}: no receipt for tx ${hashes.at(-1)} after ${receiptTries} tries; it may still land, read again.`,
      { hash: hashes.at(-1), pending: true },
    );
  };
}

/** Send `calls` in order, each landing before the next; the hash of the last. */
export async function sendAll(sendCall, calls, what) {
  let hash = null;
  for (const [i, call] of calls.entries())
    hash = await sendCall(
      call,
      calls.length > 1 ? `${what} (${i + 1} of ${calls.length})` : what,
    );
  return hash;
}

/** The latest block's time, in seconds since 1970. */
export async function chainTime(rpc) {
  const block = await rpc("eth_getBlockByNumber", ["latest", false]);
  return Number(BigInt(block.timestamp));
}
