/**
 * Where the sales contract (`contracts/seal/src/AccessSales.sol`) lives, as a build names it: `VITE_CREATON_ACCESS_SALES`
 * (its address) and, so a read of its log starts near where it began, `VITE_CREATON_ACCESS_SALES_FROM_BLOCK` (the block
 * it was deployed in; default 0), the same way `plan-access-settings.ts` names the adapter.
 *
 * The contract reads the pot's own Launcher, so it counts only beside the pot's network on the same chain, and only on a
 * network the play dollar lives on. A build that names none offers nothing about selling or buying access.
 *
 * Pure: it takes a plain record. `access-sales-settings.test.mjs` drives it under `node --test`.
 */

import { isTestMoneyNetwork } from "../pot/network.ts";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** What the app knows about the sales contract. */
export interface AccessSalesSettings {
  chainId: number;
  /** The contract's address, lower case. */
  sales: string;
  /** The block to start reading its log from. */
  fromBlock: number;
}

const unset = (value: unknown): boolean =>
  value === undefined || value === null || String(value).trim() === "";

const wholeOf = (value: unknown, min: number): number | null => {
  const n = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isSafeInteger(n) && n >= min ? n : null;
};

/**
 * The sales contract from a build's environment, or null when it names none, names no pot chain, names a chain the play
 * dollar cannot live on, or is malformed (an address that is not one, a block that is not a whole number).
 */
export function parseAccessSales(
  env: Readonly<Record<string, unknown>>,
): AccessSalesSettings | null {
  const raw = env.VITE_CREATON_ACCESS_SALES;
  const sales =
    typeof raw === "string" && ADDRESS.test(raw.trim())
      ? raw.trim().toLowerCase()
      : null;
  const chainId = wholeOf(env.VITE_CREATON_CHAIN_ID, 1);
  if (sales === null || chainId === null) return null;
  if (!isTestMoneyNetwork(chainId)) return null;
  const fromBlock = unset(env.VITE_CREATON_ACCESS_SALES_FROM_BLOCK)
    ? 0
    : wholeOf(env.VITE_CREATON_ACCESS_SALES_FROM_BLOCK, 0);
  if (fromBlock === null) return null;
  return { chainId, sales, fromBlock };
}

/** One key server a build names: where it listens and the id its sealed headers carry. */
export interface KeyServerSetting {
  url: string;
  /** 64 lower-case hex characters. */
  id: string;
}

/** The most key servers a build names. */
export const MOST_KEY_SERVERS = 16;

const SERVER_ID = /^[0-9a-fA-F]{64}$/;

const serverUrl = (value: string): string | null => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // A key server answers over a secure connection, except one on this machine (a local test network).
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:"))
    return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return url.origin + url.pathname.replace(/\/+$/, "");
};

/**
 * The key servers a build names: `VITE_CREATON_KEY_SERVERS`, a comma-separated list of `<id>@<url>` (the server's 64
 * hexadecimal characters, then its address). Null when it names none, or when ANY entry is malformed, repeated, or not over a
 * secure connection: a list with one bad entry is a wrong setting, and a wrong setting must stop where it is read, not be
 * half used. How many of them must agree is read from each sealed header, never from this setting.
 */
export function parseKeyServers(
  env: Readonly<Record<string, unknown>>,
): KeyServerSetting[] | null {
  const raw = env.VITE_CREATON_KEY_SERVERS;
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const parts = raw.split(",").map((part) => part.trim());
  if (parts.length > MOST_KEY_SERVERS) return null;
  const servers: KeyServerSetting[] = [];
  for (const part of parts) {
    const at = part.indexOf("@");
    if (at < 0) return null;
    const id = part.slice(0, at);
    const url = serverUrl(part.slice(at + 1));
    if (!SERVER_ID.test(id) || url === null) return null;
    servers.push({ url, id: id.toLowerCase() });
  }
  const ids = new Set(servers.map((s) => s.id));
  const urls = new Set(servers.map((s) => s.url));
  return ids.size === servers.length && urls.size === servers.length
    ? servers
    : null;
}
