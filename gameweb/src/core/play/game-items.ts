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
export const BUY_ITEM_FOR_MATCH_SIGNATURE =
  "buyForMatch(uint256,uint256,bytes32,address,uint16,bytes)";
export const BUY_ITEM_WITH_TOKEN_SIGNATURE = "buyWithToken(uint256,uint256)";
export const BUY_ITEM_WITH_TOKEN_FOR_MATCH_SIGNATURE =
  "buyWithTokenForMatch(uint256,uint256,bytes32,address,uint16,bytes)";
export const ERC20_APPROVE_SIGNATURE = "approve(address,uint256)";
export const ITEM_TOKEN_ID_SIGNATURE = "tokenIdFor(bytes32,string)";
export const ITEM_BALANCE_SIGNATURE = "balanceOf(address,uint256)";
export const REGISTER_ITEMS_SIGNATURE =
  "registerItems(bytes32,(string,uint256,uint256,string,bool,address)[])";
export const CREATOR_ATTESTATION_SIGNATURE = "creatorAttestation(bytes32)";

const PACKAGE_ID = /^[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export interface ItemBuyInput {
  /** The deployed GameItems contract address. */
  store: string;
  /** The game package digest (64 lower-case hex, without 0x). */
  packageId: string;
  item: Pick<
    GameItemManifest,
    "sku" | "priceWei" | "paymentToken" | "priceToken"
  >;
  /** How many copies; 1–100, matching the contract's cap. Defaults to 1. */
  quantity?: number;
  /** Optional host attribution: choose the attested `buyForMatch`/`buyWithTokenForMatch` path. */
  attribution?: MatchAttribution;
}

/** The signed match terms a host-split purchase needs (from the match response / receipt). */
export interface MatchAttribution {
  /** 32-byte id of the match (non-zero). */
  matchKey: string;
  /** The host payout address, attested with the match key and share. */
  host: string;
  /** Host share of creator net, in basis points (0–10000). */
  hostShareBps: number;
  /** EIP-712 signature from the platform match attestor, 65-byte r‖s‖v hex. */
  attestation: string;
}

export interface ItemCall {
  to: string;
  data: string;
  /** Native value as a hex quantity, e.g. "0x2386f26fc10000" for 0.01 ETH. */
  value: string;
}

/** Validate and return the item store address, or null when a setting is not an address. */
export function itemStoreAddress(value: unknown): string | null {
  return typeof value === "string" && ADDRESS.test(value.trim())
    ? value.trim()
    : null;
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

/** Whether the item is priced in an ERC-20 (its `paymentToken`) rather than native ETH. */
export function isTokenItem(
  item: Pick<GameItemManifest, "paymentToken">,
): boolean {
  return (
    typeof item.paymentToken === "string" &&
    /^0x[0-9a-fA-F]{40}$/.test(item.paymentToken)
  );
}

/** The item's unit price in its ERC-20's base units. Throws for a token item without a decimal `priceToken`. */
export function itemPriceToken(
  item: Pick<GameItemManifest, "priceToken">,
): bigint {
  if (
    typeof item.priceToken !== "string" ||
    !/^[0-9]{1,30}$/.test(item.priceToken)
  ) {
    throw new Error(
      "An item token price is a decimal amount in the payment token's base units.",
    );
  }
  return BigInt(item.priceToken);
}

function checkedAttribution(input: ItemBuyInput): MatchAttribution | null {
  const attribution = input.attribution;
  if (attribution === undefined) return null;
  if (
    !/^0x[0-9a-fA-F]{64}$/.test(attribution.matchKey) ||
    /^0x0{64}$/.test(attribution.matchKey)
  ) {
    throw new Error("A match key is a non-zero 32-byte hex value.");
  }
  if (
    !/^0x[0-9a-fA-F]{40}$/.test(attribution.host) ||
    /^0x0{40}$/.test(attribution.host)
  ) {
    throw new Error(
      "A host payout address is required for an attributed purchase.",
    );
  }
  if (
    !Number.isInteger(attribution.hostShareBps) ||
    attribution.hostShareBps < 0 ||
    attribution.hostShareBps > 10_000
  ) {
    throw new Error("The host share must be between 0 and 10000 basis points.");
  }
  if (!/^0x[0-9a-fA-F]{130}$/.test(attribution.attestation)) {
    throw new Error("A match attestation is a 65-byte hex signature.");
  }
  return attribution;
}

/** The purchase call for one item: `buy(tokenId, quantity)` (or `buyForMatch` when attributed) with exact native value. */
export function buyItemCall(input: ItemBuyInput): ItemCall {
  const store = itemStoreAddress(input.store);
  if (!store) throw new Error("The item store address is not set.");
  const quantity = input.quantity ?? 1;
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) {
    throw new Error("Item quantity must be between 1 and 100.");
  }
  const total = itemPriceWei(input.item) * BigInt(quantity);
  if (total > 2n ** 256n - 1n) throw new Error("The item price is too large.");
  const tokenId = BigInt(gameItemTokenId(input.packageId, input.item.sku));
  const attribution = checkedAttribution(input);
  return {
    to: store,
    data: attribution
      ? encodeFunctionData(
          BUY_ITEM_FOR_MATCH_SIGNATURE,
          ["uint256", "uint256", "bytes32", "address", "uint16", "bytes"],
          [
            tokenId,
            BigInt(quantity),
            attribution.matchKey,
            attribution.host,
            BigInt(attribution.hostShareBps),
            attribution.attestation,
          ],
        )
      : encodeFunctionData(
          BUY_ITEM_SIGNATURE,
          ["uint256", "uint256"],
          [tokenId, BigInt(quantity)],
        ),
    value: `0x${total.toString(16)}`,
  };
}

/**
 * The purchase calls for one item: native `buy` for an ETH item, or an exact ERC-20 `approve` followed by
 * `buyWithToken` for a token-priced item. Send them together through the passkey/wallet sender. The approval is for
 * exactly this purchase (never unlimited).
 */
export function itemBuyCalls(input: ItemBuyInput): ItemCall[] {
  const store = itemStoreAddress(input.store);
  if (!store) throw new Error("The item store address is not set.");
  const quantity = input.quantity ?? 1;
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) {
    throw new Error("Item quantity must be between 1 and 100.");
  }
  const tokenId = BigInt(gameItemTokenId(input.packageId, input.item.sku));
  const attribution = checkedAttribution(input);
  if (!isTokenItem(input.item)) {
    return [buyItemCall(input)];
  }
  const token = itemStoreAddress(input.item.paymentToken);
  if (!token) throw new Error("The item payment token is not set.");
  const total = itemPriceToken(input.item) * BigInt(quantity);
  if (total > 2n ** 256n - 1n) throw new Error("The item price is too large.");
  return [
    {
      to: token,
      data: encodeFunctionData(
        ERC20_APPROVE_SIGNATURE,
        ["address", "uint256"],
        [store, total],
      ),
      value: "0x0",
    },
    {
      to: store,
      data: attribution
        ? encodeFunctionData(
            BUY_ITEM_WITH_TOKEN_FOR_MATCH_SIGNATURE,
            ["uint256", "uint256", "bytes32", "address", "uint16", "bytes"],
            [
              tokenId,
              BigInt(quantity),
              attribution.matchKey,
              attribution.host,
              BigInt(attribution.hostShareBps),
              attribution.attestation,
            ],
          )
        : encodeFunctionData(
            BUY_ITEM_WITH_TOKEN_SIGNATURE,
            ["uint256", "uint256"],
            [tokenId, BigInt(quantity)],
          ),
      value: "0x0",
    },
  ];
}

/** `creatorAttestation(bytes32)` calldata: the attested payout address for a package (zero when none). */
export function creatorAttestationCallData(packageId: string): string {
  if (!PACKAGE_ID.test(packageId)) {
    throw new Error("A package id is 64 lower-case hex characters.");
  }
  return encodeFunctionData(
    CREATOR_ATTESTATION_SIGNATURE,
    ["bytes32"],
    [packageId],
  );
}

/**
 * The self-service `registerItems(packageId, ItemInput[])` call for an attested creator: one batch for the manifest's
 * items, with `creator` set to the caller on-chain. Send it through the attested creator's sender (no native value).
 */
export function registerItemsCall(input: {
  store: string;
  packageId: string;
  items: readonly Pick<
    GameItemManifest,
    "sku" | "priceWei" | "maxSupply" | "paymentToken" | "priceToken"
  >[];
}): ItemCall {
  const store = itemStoreAddress(input.store);
  if (!store) throw new Error("The item store address is not set.");
  if (!PACKAGE_ID.test(input.packageId)) {
    throw new Error("A package id is 64 lower-case hex characters.");
  }
  if (input.items.length === 0 || input.items.length > 50) {
    throw new Error("A registration batch needs between 1 and 50 items.");
  }
  const tuples = input.items.map((item) => {
    const tokenPriced = isTokenItem(item);
    const paymentToken = tokenPriced
      ? itemStoreAddress(item.paymentToken)
      : "0x0000000000000000000000000000000000000000";
    if (!paymentToken)
      throw new Error("An item payment token is not an address.");
    return [
      item.sku,
      tokenPriced ? itemPriceToken(item) : itemPriceWei(item),
      BigInt(item.maxSupply),
      "",
      true,
      paymentToken,
    ] as const;
  });
  return {
    to: store,
    data: encodeFunctionData(
      REGISTER_ITEMS_SIGNATURE,
      [
        "bytes32",
        {
          array: {
            tuple: [
              "string",
              "uint256",
              "uint256",
              "string",
              "bool",
              "address",
            ],
          },
        },
      ],
      [input.packageId, tuples],
    ),
    value: "0x0",
  };
}

/** A short token price for a shelf: e.g. "2 GAME" or "0.001 GAME"; `decimals` is the payment token's. */
export function formatTokenPrice(
  amount: bigint,
  decimals: number,
  symbol: string,
): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error("A token price needs 0–36 decimals.");
  }
  if (amount === 0n) return "Free";
  const unit = 10n ** BigInt(decimals);
  const whole = amount / unit;
  const fraction = (amount % unit)
    .toString()
    .padStart(decimals, "0")
    .slice(0, 4)
    .replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""} ${symbol}`;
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
  return encodeFunctionData(
    ITEM_BALANCE_SIGNATURE,
    ["address", "uint256"],
    [owner, BigInt(tokenId)],
  );
}
