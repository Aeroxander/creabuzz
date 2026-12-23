/**
 * Creator earnings from `GameItems.ItemBought` logs.
 *
 * The event is `ItemBought(uint256 indexed tokenId, address indexed buyer, uint256 quantity, uint256 paid,
 * address indexed creator, uint256 platformFee, address paymentToken, bytes32 matchKey, address host,
 * uint16 hostShareBps, uint256 hostShare)`. We query by the indexed creator topic, decode the non-indexed data, and
 * aggregate per item in the current manifest. `paid`, `platformFee` and `hostShare` are in `paymentToken` base units
 * (zero paymentToken = native ETH); net is paid minus the platform fee and the host share actually paid at purchase.
 *
 * Public RPCs limit `eth_getLogs` ranges, so `readItemSales` walks a bounded window in chunks. A caller must be honest
 * about that window: this is not a complete history index.
 */
import { decodeParameters, keccak256Hex } from "../launchpad/evmAbi.ts";
import type { GameItemManifest } from "../project/game-package.ts";
import { gameItemTokenId } from "./game-items.ts";

export const ITEM_BOUGHT_SIGNATURE =
  "ItemBought(uint256,address,uint256,uint256,address,uint256,address,bytes32,address,uint16,uint256)";

function textTopic(signature: string): string {
  const hex = Array.from(new TextEncoder().encode(signature), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return keccak256Hex(hex);
}

/** The `ItemBought` event signature topic. */
export const ITEM_BOUGHT_TOPIC = textTopic(ITEM_BOUGHT_SIGNATURE);

export interface ItemSale {
  tokenId: bigint;
  buyer: string;
  quantity: bigint;
  paid: bigint;
  platformFee: bigint;
  paymentToken: string;
  matchKey: string;
  /** Host payout address for an attributed purchase; zero address for an unattributed one. */
  host: string;
  hostShareBps: number;
  /** The part of `paid` sent to the host at purchase (zero for an unattributed purchase). */
  hostShare: bigint;
  blockNumber: number;
  transactionHash: string;
  logIndex: number;
}

export interface ItemEarningRow {
  sku: string;
  name: string;
  paymentToken: string;
  symbol: string;
  decimals: number;
  sales: number;
  quantity: bigint;
  gross: bigint;
  platformFee: bigint;
  hostShare: bigint;
  net: bigint;
}

interface RpcLog {
  address?: string;
  topics?: unknown[];
  data?: string;
  blockNumber?: string;
  transactionHash?: string;
  logIndex?: string;
  removed?: boolean;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO = "0x0000000000000000000000000000000000000000";

function checkedAddress(value: string, label: string): string {
  if (!ADDRESS.test(value)) throw new Error(`${label} must be an EVM address.`);
  return value;
}

function checkedRpc(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The earnings RPC URL is not a URL.");
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new Error(
      "The earnings RPC URL must be an http(s) URL without credentials or a fragment.",
    );
  }
  return value;
}

function addressTopic(address: string): string {
  return `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;
}

function parseSale(log: RpcLog): ItemSale | null {
  if (log.removed || !Array.isArray(log.topics) || log.topics.length < 4)
    return null;
  const [signature, tokenIdTopic, buyerTopic, creatorTopic] = log.topics;
  if (String(signature).toLowerCase() !== ITEM_BOUGHT_TOPIC.toLowerCase())
    return null;
  if (
    typeof tokenIdTopic !== "string" ||
    typeof buyerTopic !== "string" ||
    typeof creatorTopic !== "string"
  ) {
    return null;
  }
  if (typeof log.data !== "string") return null;
  let data: ReturnType<typeof decodeParameters>;
  try {
    data = decodeParameters(
      [
        "uint256",
        "uint256",
        "uint256",
        "address",
        "bytes32",
        "address",
        "uint16",
        "uint256",
      ],
      log.data,
    );
  } catch {
    return null;
  }
  const [
    quantity,
    paid,
    platformFee,
    paymentToken,
    matchKey,
    host,
    hostShareBpsRaw,
    hostShare,
  ] = data;
  if (
    typeof quantity !== "bigint" ||
    typeof paid !== "bigint" ||
    typeof platformFee !== "bigint" ||
    typeof paymentToken !== "string" ||
    typeof matchKey !== "string" ||
    typeof host !== "string" ||
    typeof hostShareBpsRaw !== "bigint" ||
    typeof hostShare !== "bigint"
  ) {
    return null;
  }
  const hostShareBps = Number(hostShareBpsRaw);
  if (
    !Number.isInteger(hostShareBps) ||
    hostShareBps < 0 ||
    hostShareBps > 10_000
  )
    return null;
  const blockNumber = Number.parseInt(String(log.blockNumber ?? "0x0"), 16);
  const logIndex = Number.parseInt(String(log.logIndex ?? "0x0"), 16);
  if (!Number.isSafeInteger(blockNumber) || !Number.isSafeInteger(logIndex))
    return null;
  return {
    tokenId: BigInt(tokenIdTopic),
    buyer: `0x${buyerTopic.slice(-40)}`,
    quantity,
    paid,
    platformFee,
    paymentToken: paymentToken.toLowerCase(),
    matchKey,
    host: host.toLowerCase(),
    hostShareBps,
    hostShare,
    blockNumber,
    transactionHash: String(log.transactionHash ?? ""),
    logIndex,
  };
}

async function rpc(
  fetchImpl: typeof fetch,
  rpcUrl: string,
  method: string,
  params: unknown[],
  timeoutMs: number,
): Promise<unknown> {
  const response = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok)
    throw new Error(`The earnings network answered ${response.status}.`);
  const body = (await response.json()) as {
    result?: unknown;
    error?: { message?: string };
  };
  if (body.error) {
    throw new Error(
      typeof body.error.message === "string"
        ? `The earnings network refused the read: ${body.error.message}`
        : "The earnings network refused the read.",
    );
  }
  return body.result;
}

/** A bounded window plus all sales found inside it. `fromBlock` is inclusive. */
export interface ItemSalesRead {
  fromBlock: number;
  toBlock: number;
  sales: ItemSale[];
}

/**
 * Read `ItemBought` logs for `creator` in `[fromBlock, toBlock]` (default: the last `windowBlocks` up to latest).
 * Chunks are 10,000 blocks by default and capped at 200 requests. A log that does not decode into the current event
 * shape is skipped; an RPC failure rejects rather than returning a partial total.
 */
export async function readItemSales(options: {
  store: string;
  creator: string;
  rpcUrl: string;
  fromBlock?: number;
  toBlock?: number;
  windowBlocks?: number;
  chunkSize?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ItemSalesRead> {
  const store = checkedAddress(options.store, "The item store");
  const creator = checkedAddress(options.creator, "The creator");
  const rpcUrl = checkedRpc(options.rpcUrl);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = Math.max(100, options.timeoutMs ?? 8_000);
  const chunkSize = options.chunkSize ?? 10_000;
  const windowBlocks = options.windowBlocks ?? 100_000;
  if (
    !Number.isSafeInteger(chunkSize) ||
    chunkSize < 1 ||
    chunkSize > 100_000
  ) {
    throw new Error(
      "The log chunk size must be a positive whole number up to 100000.",
    );
  }
  if (!Number.isSafeInteger(windowBlocks) || windowBlocks < 1) {
    throw new Error(
      "The earnings window must be a positive whole number of blocks.",
    );
  }

  let toBlock = options.toBlock;
  let fromBlock = options.fromBlock;
  if (toBlock === undefined || fromBlock === undefined) {
    const latest = Number.parseInt(
      String(await rpc(fetchImpl, rpcUrl, "eth_blockNumber", [], timeoutMs)),
      16,
    );
    if (!Number.isSafeInteger(latest) || latest < 0)
      throw new Error("The RPC returned no latest block.");
    if (toBlock === undefined) toBlock = latest;
    if (fromBlock === undefined)
      fromBlock = Math.max(0, toBlock - windowBlocks + 1);
  }
  if (
    !Number.isSafeInteger(fromBlock) ||
    fromBlock < 0 ||
    !Number.isSafeInteger(toBlock) ||
    toBlock < fromBlock
  ) {
    throw new Error("The earnings block range is invalid.");
  }
  const topic = ITEM_BOUGHT_TOPIC;
  const creatorTopic = addressTopic(creator);
  const sales: ItemSale[] = [];
  let chunks = 0;
  for (let from = fromBlock; from <= toBlock; from += chunkSize) {
    chunks += 1;
    if (chunks > 200)
      throw new Error(
        "The earnings window is too large; narrow the block range.",
      );
    const to = Math.min(toBlock, from + chunkSize - 1);
    const result = await rpc(
      fetchImpl,
      rpcUrl,
      "eth_getLogs",
      [
        {
          address: store,
          fromBlock: `0x${from.toString(16)}`,
          toBlock: `0x${to.toString(16)}`,
          topics: [topic, null, null, creatorTopic],
        },
      ],
      timeoutMs,
    );
    if (!Array.isArray(result))
      throw new Error("The RPC returned no logs array.");
    for (const raw of result as RpcLog[]) {
      const sale = parseSale(raw);
      if (sale) sales.push(sale);
    }
  }
  sales.sort((a, b) =>
    a.blockNumber === b.blockNumber
      ? a.logIndex - b.logIndex
      : a.blockNumber - b.blockNumber,
  );
  return { fromBlock, toBlock, sales };
}

/**
 * Aggregate sales for a package by SKU, using the current manifest for names, payment symbols and decimals. Logs for
 * token ids that are not in the manifest are ignored. The asset comes from the event (the sale's actual payment
 * token), so a later manifest change cannot relabel past revenue.
 */
export function summarizeItemEarnings(input: {
  sales: readonly ItemSale[];
  packageId: string;
  items: readonly Pick<
    GameItemManifest,
    | "sku"
    | "name"
    | "paymentToken"
    | "paymentSymbol"
    | "paymentDecimals"
    | "priceWei"
  >[];
}): ItemEarningRow[] {
  const byTokenId = new Map<bigint, (typeof input.items)[number]>();
  for (const item of input.items) {
    byTokenId.set(BigInt(gameItemTokenId(input.packageId, item.sku)), item);
  }
  const rows = new Map<string, ItemEarningRow>();
  for (const sale of input.sales) {
    const item = byTokenId.get(sale.tokenId);
    if (!item) continue;
    const tokenPriced = sale.paymentToken !== ZERO;
    const symbol = tokenPriced ? (item.paymentSymbol ?? "tokens") : "ETH";
    const decimals = tokenPriced ? (item.paymentDecimals ?? 18) : 18;
    const existing = rows.get(item.sku);
    if (existing) {
      existing.sales += 1;
      existing.quantity += sale.quantity;
      existing.gross += sale.paid;
      existing.platformFee += sale.platformFee;
      existing.hostShare += sale.hostShare;
      existing.net += sale.paid - sale.platformFee - sale.hostShare;
    } else {
      rows.set(item.sku, {
        sku: item.sku,
        name: item.name,
        paymentToken: sale.paymentToken,
        symbol,
        decimals,
        sales: 1,
        quantity: sale.quantity,
        gross: sale.paid,
        platformFee: sale.platformFee,
        hostShare: sale.hostShare,
        net: sale.paid - sale.platformFee - sale.hostShare,
      });
    }
  }
  return [...rows.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
}
