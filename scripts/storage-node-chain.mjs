// The chain side of scripts/storage-node.mjs: what is shared with the other programs (the JSON-RPC client, the sender,
// the errors; scripts/chain-rpc.mjs) and what is the storage network's own, the name of a refusal: the storage
// network's, its stake's, its payout's or the pot's.
import { decodeRevert } from "../packages/creaton-core/src/pot/abi-codec.ts";
import {
  LAUNCHER_ABI,
  PLAY_DOLLAR_ABI,
  SHARE_TOKEN_ABI,
  TREASURY_ABI,
} from "../packages/creaton-core/src/pot/abis.generated.ts";
import { networkRefusal } from "../packages/creaton-core/src/storage/network-calls.ts";
import { makeSender as makeBaseSender } from "./chain-rpc.mjs";

export {
  chainTime,
  failureText,
  jsonRpc,
  Refused,
  RpcError,
  SendFailed,
  sendAll,
} from "./chain-rpc.mjs";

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

/** The sender of `chain-rpc.mjs`, naming a refusal the way the storage network does. */
export const makeSender = (options) =>
  makeBaseSender({ refusalName, ...options });
