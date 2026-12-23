/**
 * Pure item helpers shared by the app, the builder SDK and tests.
 *
 * An item's token id is `keccak256(abi.encode(bytes32(packageId), string(sku)))`, the same formula as
 * `GameItems.tokenIdFor` in `contracts/pot/src/GameItems.sol`. The purchase call is the exact calldata the item store
 * expects (`buy(uint256,uint256)` with `priceWei * quantity` as the call's native value). Nothing here touches a
 * network, a wallet or React, so every surface builds the same call and tests can pin its bytes.
 */
import {
  encodeFunctionData,
  encodeParameters,
  keccak256Hex,
} from "../launchpad/evmAbi.ts";
import type { GameItemManifest } from "../project/game-package.ts";

export const BUY_ITEM_SIGNATURE = "buy(uint256,uint256)";
export const ITEM_TOKEN_ID_SIGNATURE = "tokenIdFor(bytes32,string)";
export const ITEM_BALANCE_SIGNATURE = "balanceOf(address,uint256)";

const PACKAGE_ID = /^[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export interface ItemBuyInput {
  /** The deployed GameItems contract address. */
  store: string;
  /** The game package digest (64 lower-case hex, without 0x). */
  packageId: string;
  item: Pick<GameItemManifest, "sku" | "priceWei">;
  /** How many copies; 1–100, matching the contract's cap. Defaults to 1. */
  quantity?: number;
}

export interface ItemCall {
  to: string;
  data: string;
  /** Native value as a hex quantity, e.g. "0x2386f26fc10000" for 0.01 ETH. */
  value: string;
}

/** Validate and return the item store address, or null when a setting is not an address. */
export function itemStoreAddress(value: unknown): string | null {
  return typeof value === "string" && ADDRESS.test(value.trim()) ? value.trim() : null;
}

/** The on-chain ERC-1155 id for one item of a package. */
export function gameItemTokenId(packageId: string, sku: string): string {
  if (!PACKAGE_ID.test(packageId)) {
    throw new Error("A package id is 64 lower-case hex characters.");
  }
  const encoded = encodeParameters(["bytes32", "string"], [packageId, sku]);
  return keccak256Hex(encoded);
}

/** The item's unit price in wei. Throws for a manifest value that is not a decimal price string. */
export function itemPriceWei(item: Pick<GameItemManifest, "priceWei">): bigint {
  if (!/^[0-9]{1,30}$/.test(item.priceWei)) {
    throw new Error("An item price is a decimal wei amount.");
  }
  return BigInt(item.priceWei);
}

/** The purchase call for one item: `buy(tokenId, quantity)` with the exact native value. */
export function buyItemCall(input: ItemBuyInput): ItemCall {
  const store = itemStoreAddress(input.store);
  if (!store) throw new Error("The item store address is not set.");
  const quantity = input.quantity ?? 1;
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) {
    throw new Error("Item quantity must be between 1 and 100.");
  }
  const total = itemPriceWei(input.item) * BigInt(quantity);
  if (total > 2n ** 256n - 1n) throw new Error("The item price is too large.");
  return {
    to: store,
    data: encodeFunctionData(BUY_ITEM_SIGNATURE, ["uint256", "uint256"], [
      BigInt(gameItemTokenId(input.packageId, input.item.sku)),
      BigInt(quantity),
    ]),
    value: `0x${total.toString(16)}`,
  };
}

/** A short, readable ETH price for a shelf or receipt: "0.001 ETH", "<0.0001 ETH", or "Free". */
export function formatEthPrice(wei: bigint): string {
  if (wei === 0n) return "Free";
  const whole = wei / 1_000_000_000_000_000_000n;
  const fraction = (wei % 1_000_000_000_000_000_000n)
    .toString()
    .padStart(18, "0")
    .slice(0, 4)
    .replace(/0+$/, "");
  if (whole === 0n && fraction === "") return "<0.0001 ETH";
  return `${whole}${fraction ? `.${fraction}` : ""} ETH`;
}

/** `balanceOf(address,uint256)` calldata for reading whether a passkey account owns an item. */
export function itemBalanceCallData(owner: string, tokenId: string): string {
  if (!ADDRESS.test(owner)) throw new Error("An owner address is required.");
  if (!/^0x[0-9a-fA-F]{64}$/.test(tokenId)) {
    throw new Error("A token id is a 32-byte hex value.");
  }
  return encodeFunctionData(ITEM_BALANCE_SIGNATURE, ["address", "uint256"], [
    owner,
    BigInt(tokenId),
  ]);
}
