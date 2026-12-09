// The chain side of scripts/storage-node.mjs: a JSON-RPC client with a deadline per request, and the sender that
// signs the node's own transactions (node-tx.ts) after trying each call first, so a refusal is named. Bounded: every
// request has a deadline and a receipt is waited for a fixed number of times.
import { decodeRevert } from "../packages/creaton-core/src/pot/abi-codec.ts";
import {
  LAUNCHER_ABI,
  PLAY_DOLLAR_ABI,
  SHARE_TOKEN_ABI,
  TREASURY_ABI,
} from "../packages/creaton-core/src/pot/abis.generated.ts";
import { networkRefusal } from "../packages/creaton-core/src/storage/network-calls.ts";
import { signEip1559 } from "../packages/creaton-core/src/storage/node-tx.ts";

/** The node answered a request with an error (for a call: the call was refused). */
export class RpcError extends Error {
  constructor(message, data) {
    super(message);
    this.data = data;
  }
}

/** A call the chain refuses, named. Nothing was sent. */
export class Refused extends Error {}

/** A transaction that was sent but did not run, or whose receipt never came. */
export class SendFailed extends Error {}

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
      );
    if (!res.ok) throw new Error(`The chain's node answered ${res.status}.`);
    return body.result;
  };
}

/** The name of the error a refused call carries: the storage network's, its stake's, its payout's or the pot's. */
export function refusalName(error) {
  const data = typeof error?.data === "string" ? error.data : error?.data?.data;
  const decoded =
    networkRefusal(data) ??
    decodeRevert(
      [TREASURY_ABI, LAUNCHER_ABI, PLAY_DOLLAR_ABI, SHARE_TOKEN_ABI],
      data,
    );
  return decoded?.name ?? String(error?.message ?? "refused");
}

/** A fee raised enough that a node takes the transaction in place of one at `fee`: an eighth more, and one. */
const bumped = (fee) => fee + fee / 8n + 1n;
const larger = (a, b) => (a > b ? a : b);

/**
 * The node's sender: `sendCall(call, what)` tries the call (`eth_call`, a refusal throws `Refused` with its name), then
 * reads the chain id (once), the nonce, the fees (the node's priority fee, plus twice the latest base fee) and the gas
 * (`eth_estimateGas`, with a fifth more), signs with `key`, sends, and waits for the receipt at most `receiptTries` times,
 * `receiptEveryMs` apart. A receipt with status 0, or none, throws `SendFailed`. Returns the transaction's hash.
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
  receiptTries = 120,
  receiptEveryMs = 1000,
  bumpEvery = 30,
  maxBumps = 3,
  maxFeeCap = null,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  let chainId = null;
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
      if (error instanceof RpcError)
        throw new Refused(`${what} was refused: ${refusalName(error)}`);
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
      if (error instanceof RpcError)
        throw new Refused(`${what} was refused: ${refusalName(error)}`);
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
          throw new SendFailed(`${what} was mined but failed (tx ${hash}).`);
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
      await sleep(receiptEveryMs);
    }
    throw new SendFailed(
      `${what}: no receipt for tx ${hashes.at(-1)} after ${receiptTries} tries; it may still land, read again.`,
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
