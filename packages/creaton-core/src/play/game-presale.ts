/**
 * Client helpers for a game's fixed-price token presale.
 *
 * `GameTokenPresale` is the source of truth: the app reads sold/cap/price/currency from the contract and builds the
 * exact `approve(currency, presale, cost)` + `buy(amount)` batch a passkey account or wallet sends. The manifest's
 * `token` block only says which contracts to read and how many whole tokens one click buys.
 */
import { presaleCost } from "../game-token/presale.ts";
import { encodeFunctionData } from "../launchpad/evmAbi.ts";
import type { ItemCall } from "./game-items.ts";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO = "0x0000000000000000000000000000000000000000";

/** The read-only calls the app makes against `GameTokenPresale` (each is an `eth_call` with no arguments). */
export const PRESALE_READ_CALLS = {
  sold: encodeFunctionData("sold()", [], []),
  cap: encodeFunctionData("cap()", [], []),
  price: encodeFunctionData("price()", [], []),
  tokenDecimals: encodeFunctionData("tokenDecimals()", [], []),
  currency: encodeFunctionData("currency()", [], []),
  closed: encodeFunctionData("closed()", [], []),
} as const;

export interface PresaleState {
  sold: bigint;
  cap: bigint;
  /** Price in currency base units per whole `$GAME` token. */
  price: bigint;
  tokenDecimals: number;
  /** The ERC-20 the sale is priced in (CREATE). */
  currency: string;
  closed: boolean;
  soldOut: boolean;
}

function address(value: string, label: string): string {
  if (!ADDRESS.test(value)) throw new Error(`${label} must be an EVM address.`);
  return value;
}

/** The two calls for one presale purchase: exact currency approval, then `buy(amount)` (no native value). */
export function presaleBuyCalls(input: {
  presale: string;
  currency: string;
  amount: bigint;
  cost: bigint;
}): ItemCall[] {
  const presale = address(input.presale, "The presale");
  const currency = address(input.currency, "The presale currency");
  if (currency === ZERO) throw new Error("The presale currency is not set.");
  if (typeof input.amount !== "bigint" || input.amount <= 0n) {
    throw new Error("A presale purchase needs a positive token amount.");
  }
  if (typeof input.cost !== "bigint" || input.cost <= 0n) {
    throw new Error("A presale purchase needs a positive cost.");
  }
  return [
    {
      to: currency,
      data: encodeFunctionData(
        "approve(address,uint256)",
        ["address", "uint256"],
        [presale, input.cost],
      ),
      value: "0x0",
    },
    {
      to: presale,
      data: encodeFunctionData("buy(uint256)", ["uint256"], [input.amount]),
      value: "0x0",
    },
  ];
}

/** What `pack` base units cost at the given whole-token price (rounded up, matching the contract). */
export function presalePackCost(
  pack: bigint,
  price: bigint,
  tokenDecimals: number,
): bigint {
  return presaleCost(pack, price, tokenDecimals);
}

async function ethCall(
  fetchImpl: typeof fetch,
  rpcUrl: string,
  to: string,
  data: string,
  timeoutMs: number,
): Promise<string> {
  const response = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to, data }, "latest"],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok)
    throw new Error(`The presale network answered ${response.status}.`);
  const body = (await response.json()) as {
    result?: unknown;
    error?: { message?: string };
  };
  if (body.error) {
    throw new Error(
      typeof body.error.message === "string"
        ? `The presale network refused the read: ${body.error.message}`
        : "The presale network refused the read.",
    );
  }
  if (
    typeof body.result !== "string" ||
    !/^0x[0-9a-fA-F]+$/.test(body.result)
  ) {
    throw new Error("The presale network returned no value.");
  }
  return body.result;
}

/**
 * Read the live sale state. The contract is the authority for price, sold count, cap, currency and closed flag; a
 * read failure rejects (the card stays hidden rather than showing a made-up price).
 */
export async function readPresaleState(options: {
  presale: string;
  rpcUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<PresaleState> {
  const presale = address(options.presale, "The presale");
  let url: URL;
  try {
    url = new URL(options.rpcUrl);
  } catch {
    throw new Error("The presale RPC URL is not a URL.");
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new Error(
      "The presale RPC URL must be an http(s) URL without credentials or a fragment.",
    );
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = Math.max(100, options.timeoutMs ?? 8_000);
  const read = (data: string): Promise<string> =>
    ethCall(fetchImpl, options.rpcUrl, presale, data, timeoutMs);
  const [soldRaw, capRaw, priceRaw, decimalsRaw, currencyRaw, closedRaw] =
    await Promise.all([
      read(PRESALE_READ_CALLS.sold),
      read(PRESALE_READ_CALLS.cap),
      read(PRESALE_READ_CALLS.price),
      read(PRESALE_READ_CALLS.tokenDecimals),
      read(PRESALE_READ_CALLS.currency),
      read(PRESALE_READ_CALLS.closed),
    ]);
  const sold = BigInt(soldRaw);
  const cap = BigInt(capRaw);
  const tokenDecimals = Number(BigInt(decimalsRaw));
  if (
    !Number.isInteger(tokenDecimals) ||
    tokenDecimals < 0 ||
    tokenDecimals > 36
  ) {
    throw new Error("The presale returned invalid token decimals.");
  }
  const currency = `0x${currencyRaw.slice(-40)}`;
  if (!ADDRESS.test(currency))
    throw new Error("The presale returned no currency.");
  return {
    sold,
    cap,
    price: BigInt(priceRaw),
    tokenDecimals,
    currency,
    closed: BigInt(closedRaw) !== 0n,
    soldOut: cap > 0n && sold >= cap,
  };
}
