// The chain side of the storage loop's drivers (scripts/storage-loop.mjs and scripts/storage-loop-many.mjs): the
// JSON-RPC client for anvil, the sends from its unlocked development accounts (each tried first, so a refusal is read
// back by name, then mined, and its receipt must say it ran), and the clock.
import { decodeRevert } from "../packages/creaton-core/src/pot/abi-codec.ts";
import {
  LAUNCHER_ABI,
  PLAY_DOLLAR_ABI,
  TREASURY_ABI,
} from "../packages/creaton-core/src/pot/abis.generated.ts";
import { networkRefusal } from "../packages/creaton-core/src/storage/network-calls.ts";

/** A call a driver sent was refused, or was mined and failed. */
export class Refused extends Error {}

/** The chain at `rpcUrl`: `rpc`, `read` (the shared ReadCall), `send`, `sendAll`, `refusedWith`, `chainTime`, `moveClock`, `accounts`. */
export function makeChain(rpcUrl) {
  let rpcId = 0;
  async function rpc(method, params = []) {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    });
    const body = await res.json();
    if (body.error)
      throw Object.assign(new Error(body.error.message), {
        data: body.error.data,
      });
    return body.result;
  }

  /** The ReadCall the shared reads take. */
  const read = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);

  /** The name of the error a refused call carries, from the storage network's ABIs and the pot's. */
  function refusalName(error) {
    const data = typeof error.data === "string" ? error.data : error.data?.data;
    const decoded =
      networkRefusal(data) ??
      decodeRevert([TREASURY_ABI, LAUNCHER_ABI, PLAY_DOLLAR_ABI], data);
    return decoded?.name ?? error.message;
  }

  /** Send one call from `from`: tried first, so a refusal is named; then mined, and its receipt must say it ran. */
  async function send(from, call, what) {
    try {
      await rpc("eth_call", [{ from, to: call.to, data: call.data }, "latest"]);
    } catch (error) {
      throw new Refused(`${what} was refused: ${refusalName(error)}`);
    }
    const hash = await rpc("eth_sendTransaction", [
      {
        from,
        to: call.to,
        data: call.data,
        value: call.value,
        gas: "0xe4e1c0",
      },
    ]);
    for (let i = 0; i < 200; i += 1) {
      const receipt = await rpc("eth_getTransactionReceipt", [hash]);
      if (receipt) {
        if (receipt.status !== "0x1")
          throw new Refused(`${what} was mined but failed (${hash})`);
        return receipt;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`${what}: no receipt for ${hash}`);
  }

  async function sendAll(from, calls, what) {
    for (const [i, call] of calls.entries())
      await send(from, call, `${what} (${i + 1} of ${calls.length})`);
  }

  /** The error a call that must be refused is refused with. */
  async function refusedWith(from, call) {
    try {
      await rpc("eth_call", [{ from, to: call.to, data: call.data }, "latest"]);
    } catch (error) {
      return refusalName(error);
    }
    return "accepted";
  }

  async function chainTime() {
    const block = await rpc("eth_getBlockByNumber", ["latest", false]);
    return Number(BigInt(block.timestamp));
  }

  /** Move the chain's clock forward by `seconds` and mine a block there. */
  async function moveClock(seconds) {
    await rpc("evm_increaseTime", [seconds]);
    await rpc("evm_mine", []);
  }

  const accounts = async () =>
    (await rpc("eth_accounts")).map((a) => a.toLowerCase());
  return {
    rpc,
    read,
    send,
    sendAll,
    refusedWith,
    chainTime,
    moveClock,
    accounts,
  };
}
