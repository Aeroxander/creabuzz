/**
 * The trusted host's item-ownership check.
 *
 * A player signs an EIP-712 ItemEntitlement proof with their wallet or passkey smart account. The host verifies the
 * signature (EOA recovery or ERC-1271), then reads the configured ERC-1155 GameItems `balanceOf` on the item chain.
 * The client never supplies a balance; it only supplies the proof, owner, SKUs and deadline. The package and match
 * key come from the host's own match registry.
 */
import {
  gameItemTokenId,
  itemBalanceCallData,
} from "@creaton/core/play/game-items.ts";
import {
  type ItemEntitlementInput,
  itemEntitlementDigest,
  verifyItemEntitlementSignature,
} from "@creaton/core/play/item-entitlement.ts";
import { encodeFunctionData } from "@creaton/core/launchpad/evmAbi.ts";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HEX = /^0x[0-9a-fA-F]+$/;
const ERC1271_MAGIC = "0x1626ba7e";

export interface ItemBalance {
  sku: string;
  tokenId: string;
  balance: bigint;
  owned: boolean;
}

interface RpcReply {
  result?: unknown;
  error?: { message?: unknown };
}

async function rpc(
  rpcUrl: string,
  method: string,
  params: unknown[],
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error("The item RPC did not answer.");
  }
  if (!response.ok) throw new Error("The item RPC refused the read.");
  let body: RpcReply;
  try {
    body = (await response.json()) as RpcReply;
  } catch {
    throw new Error("The item RPC answered with invalid JSON.");
  }
  if (body.error) throw new Error("The item RPC returned an error.");
  return body.result;
}

/** Read `balanceOf` for each SKU from the GameItems store. Rejects on any RPC failure rather than guessing zero. */
export async function readItemBalances(input: {
  rpcUrl: string;
  store: string;
  owner: string;
  packageId: string;
  skus: readonly string[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ItemBalance[]> {
  if (!/^0x[0-9a-fA-F]{40}$/.test(input.store) || /^0x0{40}$/.test(input.store))
    throw new Error("The item store address is invalid.");
  if (!ADDRESS.test(input.owner) || /^0x0{40}$/.test(input.owner))
    throw new Error("The owner address is invalid.");
  if (!/^[0-9a-f]{64}$/.test(input.packageId))
    throw new Error("The package id is invalid.");
  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs = Math.max(1_000, input.timeoutMs ?? 8_000);
  const out: ItemBalance[] = [];
  for (const sku of input.skus) {
    const tokenId = gameItemTokenId(input.packageId, sku);
    const raw = await rpc(
      input.rpcUrl,
      "eth_call",
      [
        { to: input.store, data: itemBalanceCallData(input.owner, tokenId) },
        "latest",
      ],
      fetchImpl,
      timeoutMs,
    );
    if (typeof raw !== "string" || !HEX.test(raw))
      throw new Error("The item RPC returned an unexpected balance.");
    const balance = BigInt(raw);
    out.push({ sku, tokenId, balance, owned: balance > 0n });
  }
  return out;
}

/**
 * Whether `owner` accepts the EIP-712 digest: smart accounts answer ERC-1271 `isValidSignature`; an EOA's 65-byte
 * signature is recovered locally. A contract that returns anything but the magic value, or a failed call, is a no.
 */
export async function ownerAcceptsEntitlement(input: {
  rpcUrl: string;
  owner: string;
  entitlement: ItemEntitlementInput;
  signature: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<boolean> {
  if (input.owner.toLowerCase() !== input.entitlement.owner.toLowerCase())
    return false;
  if (
    !/^0x[0-9a-fA-F]{130}$/.test(input.signature) &&
    !/^0x([0-9a-fA-F]{2})+$/.test(input.signature)
  )
    return false;
  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs = Math.max(1_000, input.timeoutMs ?? 8_000);
  let code: unknown;
  try {
    code = await rpc(
      input.rpcUrl,
      "eth_getCode",
      [input.owner, "latest"],
      fetchImpl,
      timeoutMs,
    );
  } catch {
    // Without a chain answer we cannot safely treat a contract signature as valid; try EOA recovery below only if the
    // signature is exactly 65 bytes (an EOA cannot be a contract at the same address in this transaction's view).
    return verifyItemEntitlementSignature(input.entitlement, input.signature);
  }
  const isContract =
    typeof code === "string" && code !== "0x" && code !== "0x0";
  if (!isContract)
    return verifyItemEntitlementSignature(input.entitlement, input.signature);
  const digest = itemEntitlementDigest(input.entitlement);
  const data = encodeFunctionData(
    "isValidSignature(bytes32,bytes)",
    ["bytes32", "bytes"],
    [digest, input.signature],
  );
  try {
    const result = await rpc(
      input.rpcUrl,
      "eth_call",
      [{ to: input.owner, data }, "latest"],
      fetchImpl,
      timeoutMs,
    );
    return (
      typeof result === "string" &&
      result.slice(0, 10).toLowerCase() === ERC1271_MAGIC
    );
  } catch {
    return false;
  }
}
