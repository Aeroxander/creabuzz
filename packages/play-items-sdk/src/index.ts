/**
 * Creaton Play's builder SDK for items and entitlements.
 *
 * A game's package manifest lists its items. The platform registers them in the one `GameItems` ERC-1155 store; a
 * player buys with their passkey account or wallet (the app's item shelf), and a game can read which items that account
 * owns with this module. It also exposes the exact token id / buy calldata helpers, so a game's own checkout cannot
 * build a different purchase than the contract expects.
 *
 * The player's item account comes from the Play room frame: `readItemOwner()` reads `creatonItemOwner` when present, or
 * asks the parent app over the small `creaton-items` / `creaton-room` postMessage bridge. Nothing here signs a
 * transaction or holds a key.
 */
import {
  buyItemCall,
  formatEthPrice,
  formatTokenPrice,
  gameItemTokenId,
  isTokenItem,
  itemBalanceCallData,
  itemBuyCalls,
  itemPriceToken,
  itemPriceWei,
  itemStoreAddress,
  type ItemBuyInput,
  type ItemCall,
} from "@creaton/core/play/game-items.ts";
import type { GameItemManifest } from "@creaton/core/project/game-package.ts";

export {
  buyItemCall,
  formatEthPrice,
  formatTokenPrice,
  gameItemTokenId,
  isTokenItem,
  itemBuyCalls,
  itemPriceToken,
  itemPriceWei,
  itemStoreAddress,
};
export type { ItemBuyInput, ItemCall };

export const PLAY_ITEMS_SDK_VERSION = "1.0.0";

export interface ItemSettings {
  /** The deployed GameItems store address (from the app frame's `creatonItemStore`). */
  store: string;
  /** The item chain's JSON-RPC URL (from `creatonItemRpc`). */
  rpcUrl: string;
  /** The game package digest (from `creatonItemPackage`), for computing token ids. */
  packageId: string;
}

export interface OwnedItem {
  sku: string;
  name: string;
  description?: string;
  /** 0x-prefixed ERC-1155 token id for this package and SKU. */
  tokenId: string;
  /** How many copies this account owns (usually 0 or 1). */
  balance: bigint;
  priceWei: string;
  /** Set when the item is priced in an ERC-20 instead of native ETH. */
  paymentToken?: string;
  priceToken?: string;
  paymentSymbol?: string;
  paymentDecimals?: number;
}

/** A short-lived EIP-712 proof the Play parent signs for a game: bind owner, match, package, SKUs and deadline. */
export interface ItemEntitlementProof {
  owner: string;
  signature: string;
  deadline: number;
}

export interface ReadEntitlementOptions {
  /** SKUs the game is about to use. */
  skus: readonly string[];
  /** Unix seconds; defaults to two minutes from now. The host accepts at most five minutes ahead. */
  deadline?: number;
  /** How long to wait for the parent app to answer; defaults to 5 s. */
  timeoutMs?: number;
}

/**
 * Ask the Play parent to sign an ItemEntitlement proof with the player's wallet/passkey account. Returns null outside
 * a Play frame, when the game has no match/package context, or if the person cannot sign right now. The game sends the
 * proof to the host's `/__host/items/check`; never trust an owner address without it.
 */
export function readItemEntitlement(
  options: ReadEntitlementOptions,
): Promise<ItemEntitlementProof | null> {
  if (
    typeof window === "undefined" ||
    !window.parent ||
    window.parent === window
  )
    return Promise.resolve(null);
  const deadline = options.deadline ?? Math.floor(Date.now() / 1000) + 120;
  const timeoutMs = Math.max(50, options.timeoutMs ?? 5_000);
  return new Promise((resolve) => {
    let done = false;
    const finish = (proof: ItemEntitlementProof | null): void => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(proof);
    };
    const onMessage = (event: MessageEvent): void => {
      if (event.source !== window.parent) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;
      const message = data as {
        source?: unknown;
        type?: unknown;
        owner?: unknown;
        signature?: unknown;
        deadline?: unknown;
      };
      if (
        message.source !== "creaton-room" ||
        message.type !== "item-entitlement"
      )
        return;
      if (
        typeof message.owner === "string" &&
        ADDRESS.test(message.owner) &&
        typeof message.signature === "string" &&
        /^0x[0-9a-fA-F]+$/.test(message.signature) &&
        message.deadline === deadline
      ) {
        finish({
          owner: message.owner,
          signature: message.signature,
          deadline,
        });
      } else {
        finish(null);
      }
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    window.addEventListener("message", onMessage);
    try {
      window.parent.postMessage(
        {
          source: "creaton-items",
          type: "item-entitlement",
          skus: [...options.skus],
          deadline,
        },
        "*",
      );
    } catch {
      finish(null);
    }
  });
}

export interface ReadOwnedOptions {
  /** An HTTP(S) JSON-RPC endpoint on the item chain (Robinhood Chain 4663 / testnet 46630). */
  rpcUrl: string;
  /** The deployed GameItems store address. */
  store: string;
  /** The game's package digest (64 lower-case hex). */
  packageId: string;
  /** The item-owning account — usually the result of `readItemOwner()`. */
  owner: string;
  /** The package's `manifest.items`. */
  items: readonly GameItemManifest[];
  /** Injectable for tests or a custom transport. */
  fetchImpl?: typeof fetch;
  /** Per-request timeout; defaults to 8 s. */
  timeoutMs?: number;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const PACKAGE_ID = /^[0-9a-f]{64}$/;
const HEX = /^0x[0-9a-fA-F]+$/;

function validRpc(value: unknown): string {
  if (typeof value !== "string") throw new Error("An RPC URL is required.");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The item RPC URL is not a URL.");
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new Error(
      "The item RPC URL must be an http(s) URL without credentials or a fragment.",
    );
  }
  return value;
}

function validOwner(value: unknown): string {
  if (typeof value !== "string" || !ADDRESS.test(value)) {
    throw new Error("An item owner address is required (0x + 40 hex).");
  }
  return value;
}

/** The item account carried in a query string as `creatonItemOwner`, or null when absent/invalid. */
export function itemOwnerFromSearch(search: string): string | null {
  const owner = new URLSearchParams(search).get("creatonItemOwner");
  return owner !== null && ADDRESS.test(owner) ? owner : null;
}

/**
 * The item settings the Play app puts in a game frame: store address, RPC URL and package digest, or null when any is
 * missing or invalid. A builder can also pass these itself when running a game outside a Play room.
 */
export function itemSettingsFromSearch(search: string): ItemSettings | null {
  const params = new URLSearchParams(search);
  const store = itemStoreAddress(params.get("creatonItemStore"));
  const rpc = params.get("creatonItemRpc");
  const packageId = params.get("creatonItemPackage");
  if (!store || !rpc || !packageId) return null;
  try {
    validRpc(rpc);
  } catch {
    return null;
  }
  if (!PACKAGE_ID.test(packageId)) return null;
  return { store, rpcUrl: rpc, packageId };
}

/** Read `itemSettingsFromSearch` from the current frame (or an explicit query string). */
export function readItemSettings(search?: string): ItemSettings | null {
  return itemSettingsFromSearch(
    search ?? (typeof window !== "undefined" ? window.location.search : ""),
  );
}

/**
 * The player's item account. A game frame may carry it as `creatonItemOwner`; otherwise this asks the Play parent over
 * postMessage and resolves with the address (or null when the game is not in a Play frame or the person has no account
 * available yet). Safe to call more than once.
 */
export function readItemOwner(
  options: { search?: string; timeoutMs?: number } = {},
): Promise<string | null> {
  const direct = itemOwnerFromSearch(
    options.search ??
      (typeof window !== "undefined" ? window.location.search : ""),
  );
  if (direct) return Promise.resolve(direct);
  if (
    typeof window === "undefined" ||
    !window.parent ||
    window.parent === window
  ) {
    return Promise.resolve(null);
  }
  const timeoutMs = Math.max(50, options.timeoutMs ?? 3_000);
  return new Promise((resolve) => {
    let done = false;
    const finish = (owner: string | null): void => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(owner);
    };
    const onMessage = (event: MessageEvent): void => {
      if (event.source !== window.parent) return;
      const data: unknown = event.data;
      if (!data || typeof data !== "object") return;
      const message = data as {
        source?: unknown;
        type?: unknown;
        owner?: unknown;
      };
      if (message.source !== "creaton-room" || message.type !== "item-owner")
        return;
      finish(
        typeof message.owner === "string" && ADDRESS.test(message.owner)
          ? message.owner
          : null,
      );
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    window.addEventListener("message", onMessage);
    try {
      window.parent.postMessage(
        { source: "creaton-items", type: "ready" },
        "*",
      );
    } catch {
      finish(null);
    }
  });
}

async function readBalance(
  fetchImpl: typeof fetch,
  rpcUrl: string,
  store: string,
  owner: string,
  tokenId: string,
  timeoutMs: number,
): Promise<bigint> {
  let response: Response;
  try {
    response = await fetchImpl(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [
          { to: store, data: itemBalanceCallData(owner, tokenId) },
          "latest",
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new Error(
      `Could not reach the item network${error instanceof Error ? `: ${error.message}` : "."}`,
    );
  }
  if (!response.ok) {
    throw new Error(`The item network answered ${response.status}.`);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error("The item network returned something that was not JSON.");
  }
  const reply = body as { result?: unknown; error?: { message?: unknown } };
  if (reply.error) {
    throw new Error(
      typeof reply.error.message === "string"
        ? `The item network refused the read: ${reply.error.message}`
        : "The item network refused the read.",
    );
  }
  if (typeof reply.result !== "string" || !HEX.test(reply.result)) {
    throw new Error("The item network returned no balance.");
  }
  return BigInt(reply.result);
}

/**
 * Read one item's balance for an account. The caller supplies a valid owner and the package's item; returns the
 * ERC-1155 balance (0 when the account owns none).
 */
export async function itemBalance(
  options: Pick<
    ReadOwnedOptions,
    "rpcUrl" | "store" | "packageId" | "owner" | "fetchImpl" | "timeoutMs"
  > & { sku: string },
): Promise<bigint> {
  const rpcUrl = validRpc(options.rpcUrl);
  const store = itemStoreAddress(options.store);
  if (!store) throw new Error("The item store address is not set.");
  if (!PACKAGE_ID.test(options.packageId)) {
    throw new Error("A package id is 64 lower-case hex characters.");
  }
  const owner = validOwner(options.owner);
  const tokenId = gameItemTokenId(options.packageId, options.sku);
  return readBalance(
    options.fetchImpl ?? fetch,
    rpcUrl,
    store,
    owner,
    tokenId,
    Math.max(100, options.timeoutMs ?? 8_000),
  );
}

/**
 * All items from the package's manifest that `owner` currently owns. The balances come from the GameItems contract on
 * the chain of `rpcUrl`; the order follows `items`. A failed read rejects — never returns an empty inventory as if the
 * account owned nothing.
 */
export async function ownedItems(
  options: ReadOwnedOptions,
): Promise<OwnedItem[]> {
  const rpcUrl = validRpc(options.rpcUrl);
  const store = itemStoreAddress(options.store);
  if (!store) throw new Error("The item store address is not set.");
  if (!PACKAGE_ID.test(options.packageId)) {
    throw new Error("A package id is 64 lower-case hex characters.");
  }
  const owner = validOwner(options.owner);
  if (!Array.isArray(options.items))
    throw new Error("The game's item list is required.");
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = Math.max(100, options.timeoutMs ?? 8_000);
  const rows: OwnedItem[] = [];
  for (const item of options.items) {
    const tokenId = gameItemTokenId(options.packageId, item.sku);
    const balance = await readBalance(
      fetchImpl,
      rpcUrl,
      store,
      owner,
      tokenId,
      timeoutMs,
    );
    if (balance > 0n) {
      rows.push({
        sku: item.sku,
        name: item.name,
        ...(item.description ? { description: item.description } : {}),
        tokenId,
        balance,
        priceWei: item.priceWei,
        ...(item.paymentToken
          ? {
              paymentToken: item.paymentToken,
              priceToken: item.priceToken,
              paymentSymbol: item.paymentSymbol,
              paymentDecimals: item.paymentDecimals,
            }
          : {}),
      });
    }
  }
  return rows;
}
