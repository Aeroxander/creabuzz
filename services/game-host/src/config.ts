import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { type IsolationConfig, isolationConfigFromEnv } from "./isolation.js";

/** The service directory, so the default data dir and package imports live under the installed host. */
export const SERVICE_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const DEFAULT_LISTEN = { hostname: "127.0.0.1", port: 3110 } as const;

const HOST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PACKAGE_ID = /^[0-9a-f]{64}$/;

export interface ListenAddress {
  hostname: string;
  port: number;
}

/** A host that can host a package whose creator turned community hosting off: only the platform's own host. */
export type HostKind = "first-party" | "community";

/** `BUZZ_GAME_HOST_KIND`: `first-party` or `community` (the default). */
export function hostKindFromEnv(raw: string | undefined): HostKind {
  const value = (raw ?? "").trim();
  if (value === "") return "community";
  if (value === "first-party" || value === "community") return value;
  throw new Error("BUZZ_GAME_HOST_KIND must be first-party or community");
}

export interface HostConfig {
  hostId: string;
  hostName: string;
  hostKind: HostKind;
  region: string;
  capacity: number;
  listen: ListenAddress;
  dataDir: string;
  contentUrl?: string;
  /** Package ids to load at startup; `["*"]` allows lazy loading on the first match request. */
  packages: string[];
  roomsUrl?: string;
  /** Shared secret for /hosts/register and /hosts/heartbeat, when the matchmaker requires one. */
  hostToken?: string;
  /** EVM address that receives this host's share of attributed item sales (BUZZ_GAME_HOST_PAYOUT). */
  payout?: string;
  gatewayUrl?: string;
  tunnelToken?: string;
  /** The base players and the platform reach; direct by default, or `${gatewayPublicUrl}/h/${hostId}`. */
  publicUrl: string;
  matchPublicKey?: string;
  /** Optional Nostr host offer: HTTP(S) relay base and the host's own secret key. Both or neither. */
  offerRelayUrl?: string;
  offerSecretKey?: string;
  /** Opt-in: pick up packages players are waiting for from game-rooms and load them. */
  autoHost: boolean;
  /** Most packages one auto-host poll picks up. */
  autoLimit: number;
  /** Opt-in: republish the host's signed match receipts as Nostr events (needs the Nostr relay/key and rooms URL). */
  nostrReceipts: boolean;
  /** B1 execution mode; `docker` is the approved mode for open/community registration. */
  isolation: IsolationConfig;
}

function parsePort(raw: string, name: string): number {
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be a port number between 1 and 65535`);
  }
  return port;
}

/** `BUZZ_GAME_HOST_LISTEN` (`host:port`) wins; otherwise HOST/PORT; otherwise loopback 3110. */
export function listenAddress(
  env: NodeJS.ProcessEnv = process.env,
): ListenAddress {
  const explicit = env.BUZZ_GAME_HOST_LISTEN?.trim();
  if (explicit) {
    const split = explicit.lastIndexOf(":");
    if (split <= 0) throw new Error("BUZZ_GAME_HOST_LISTEN must be host:port");
    return {
      hostname: explicit.slice(0, split).replace(/^\[|\]$/g, ""),
      port: parsePort(explicit.slice(split + 1), "BUZZ_GAME_HOST_LISTEN"),
    };
  }
  const hostname = env.HOST?.trim() || DEFAULT_LISTEN.hostname;
  const rawPort = env.PORT?.trim() || String(DEFAULT_LISTEN.port);
  return { hostname, port: parsePort(rawPort, "PORT") };
}

function cleanUrl(
  raw: string | undefined,
  name: string,
  protocols: string[],
): string | undefined {
  const value = (raw ?? "").trim().replace(/\/+$/, "");
  if (value === "") return undefined;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be a URL`);
  }
  if (!protocols.includes(parsed.protocol)) {
    throw new Error(`${name} must start with ${protocols.join(" or ")}`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(
      `${name} must not contain credentials, a query or a fragment`,
    );
  }
  return value;
}

export function packageAllowlistFromEnv(raw: string | undefined): string[] {
  const values = (raw ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "");
  const out: string[] = [];
  for (const value of values) {
    if (value !== "*" && !PACKAGE_ID.test(value)) {
      throw new Error(
        `BUZZ_GAME_HOST_PACKAGES contains a non-package id: ${value.slice(0, 40)}`,
      );
    }
    if (!out.includes(value)) out.push(value);
  }
  return out;
}

function urlHost(hostname: string): string {
  return hostname.includes(":") ? `[${hostname}]` : hostname;
}

async function hostIdFor(
  env: NodeJS.ProcessEnv,
  dataDir: string,
): Promise<string> {
  const configured = env.BUZZ_GAME_HOST_ID?.trim();
  if (configured) {
    if (!HOST_ID.test(configured)) {
      throw new Error(
        "BUZZ_GAME_HOST_ID must be 1-64 letters, digits, '_' or '-'",
      );
    }
    return configured;
  }
  const file = join(dataDir, "host-id");
  try {
    const stored = (await readFile(file, "utf8")).trim();
    if (HOST_ID.test(stored)) return stored;
  } catch {
    // First run; generate one below.
  }
  const generated = randomBytes(12).toString("base64url");
  await mkdir(dataDir, { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}`;
  await writeFile(temporary, `${generated}\n`, "utf8");
  const { rename } = await import("node:fs/promises");
  await rename(temporary, file);
  return generated;
}

/**
 * Read the host's settings. The host id is generated once and persisted under the data dir; the public URL is direct
 * (`http://<listen>`) unless a gateway is configured, in which case it is the gateway's `/h/<hostId>` base.
 */
/**
 * `BUZZ_GAME_HOST_NOSTR_RELAY` + `BUZZ_GAME_HOST_NOSTR_KEY`: an optional public host offer on Nostr. Both must be set
 * together; the key never leaves this process except as a signature. Invalid keys are refused by the publisher.
 */
export function hostOfferFromEnv(env: NodeJS.ProcessEnv): {
  relayUrl: string;
  secretKey: string;
} | null {
  const rawRelay = env.BUZZ_GAME_HOST_NOSTR_RELAY?.trim() || "";
  const rawKey = env.BUZZ_GAME_HOST_NOSTR_KEY?.trim() || "";
  if (rawRelay === "" && rawKey === "") return null;
  if (rawRelay === "" || rawKey === "") {
    throw new Error(
      "BUZZ_GAME_HOST_NOSTR_RELAY and BUZZ_GAME_HOST_NOSTR_KEY must be set together",
    );
  }
  const relayUrl = cleanUrl(rawRelay, "BUZZ_GAME_HOST_NOSTR_RELAY", [
    "http:",
    "https:",
  ]);
  if (!relayUrl) throw new Error("BUZZ_GAME_HOST_NOSTR_RELAY is invalid");
  return { relayUrl, secretKey: rawKey };
}

export async function hostConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): Promise<HostConfig> {
  const listen = listenAddress(env);
  const rawDataDir = env.BUZZ_GAME_HOST_DATA_DIR?.trim();
  const dataDir = rawDataDir
    ? resolve(process.cwd(), rawDataDir)
    : join(SERVICE_DIR, ".data", "game-host");
  const hostId = await hostIdFor(env, dataDir);
  const packages = packageAllowlistFromEnv(env.BUZZ_GAME_HOST_PACKAGES);
  const contentUrl = cleanUrl(
    env.BUZZ_GAME_CONTENT_URL,
    "BUZZ_GAME_CONTENT_URL",
    ["http:", "https:"],
  );
  if ((packages.length > 0 || packages.includes("*")) && !contentUrl) {
    throw new Error(
      "BUZZ_GAME_CONTENT_URL is required when BUZZ_GAME_HOST_PACKAGES is set",
    );
  }
  const roomsUrl = cleanUrl(env.BUZZ_GAME_ROOMS_URL, "BUZZ_GAME_ROOMS_URL", [
    "http:",
    "https:",
  ]);
  const hostToken = env.BUZZ_GAME_HOST_TOKEN?.trim() || undefined;
  const payout = env.BUZZ_GAME_HOST_PAYOUT?.trim() || undefined;
  if (
    payout !== undefined &&
    (!/^0x[0-9a-fA-F]{40}$/.test(payout) || /^0x0{40}$/.test(payout))
  ) {
    throw new Error("BUZZ_GAME_HOST_PAYOUT must be a non-zero EVM address");
  }
  const gatewayUrl = cleanUrl(
    env.BUZZ_GAME_GATEWAY_URL,
    "BUZZ_GAME_GATEWAY_URL",
    ["ws:", "wss:"],
  );
  let gatewayPublicUrl = cleanUrl(
    env.BUZZ_GAME_GATEWAY_PUBLIC_URL,
    "BUZZ_GAME_GATEWAY_PUBLIC_URL",
    ["http:", "https:"],
  );
  if (gatewayUrl && !gatewayPublicUrl) {
    gatewayPublicUrl = gatewayUrl.replace(/^ws(s?):\/\//, "http$1://");
  }
  if (gatewayPublicUrl && !gatewayUrl) {
    throw new Error(
      "BUZZ_GAME_GATEWAY_URL is required when BUZZ_GAME_GATEWAY_PUBLIC_URL is set",
    );
  }
  let publicUrl: string;
  if (gatewayPublicUrl) {
    publicUrl = `${gatewayPublicUrl}/h/${hostId}`;
  } else {
    const configured = cleanUrl(
      env.BUZZ_GAME_HOST_PUBLIC_URL,
      "BUZZ_GAME_HOST_PUBLIC_URL",
      ["http:", "https:"],
    );
    const host =
      listen.hostname === "0.0.0.0" || listen.hostname === "::"
        ? "127.0.0.1"
        : listen.hostname;
    publicUrl = configured ?? `http://${urlHost(host)}:${listen.port}`;
  }
  const rawCapacity = env.BUZZ_GAME_HOST_CAPACITY?.trim();
  const capacity =
    rawCapacity === undefined || rawCapacity === "" ? 8 : Number(rawCapacity);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 64) {
    throw new Error(
      "BUZZ_GAME_HOST_CAPACITY must be a whole number between 1 and 64",
    );
  }
  const name = (env.BUZZ_GAME_HOST_NAME?.trim() || "Creaton game host").slice(
    0,
    80,
  );
  const region = (env.BUZZ_GAME_HOST_REGION?.trim() || "local").slice(0, 32);
  const hostKind = hostKindFromEnv(env.BUZZ_GAME_HOST_KIND);
  const isolation = isolationConfigFromEnv(env);
  const tunnelToken = env.BUZZ_GAME_TUNNEL_TOKEN?.trim() || undefined;
  const matchPublicKey = env.BUZZ_GAME_MATCH_PUBLIC_KEY?.trim() || undefined;
  const offer = hostOfferFromEnv(env);
  const rawAuto = env.BUZZ_GAME_HOST_AUTO?.trim() ?? "";
  if (
    rawAuto !== "" &&
    rawAuto !== "1" &&
    rawAuto !== "0" &&
    rawAuto !== "true" &&
    rawAuto !== "false"
  ) {
    throw new Error("BUZZ_GAME_HOST_AUTO must be 1/true or 0/false");
  }
  const autoHost = rawAuto === "1" || rawAuto === "true";
  const rawAutoLimit = env.BUZZ_GAME_HOST_AUTO_LIMIT?.trim();
  const autoLimit =
    rawAutoLimit === undefined || rawAutoLimit === ""
      ? 3
      : Number(rawAutoLimit);
  if (!Number.isInteger(autoLimit) || autoLimit < 1 || autoLimit > 20) {
    throw new Error(
      "BUZZ_GAME_HOST_AUTO_LIMIT must be a whole number between 1 and 20",
    );
  }
  if (autoHost && (!contentUrl || !roomsUrl)) {
    throw new Error(
      "BUZZ_GAME_CONTENT_URL and BUZZ_GAME_ROOMS_URL are required when BUZZ_GAME_HOST_AUTO is on",
    );
  }
  const rawReceipts = env.BUZZ_GAME_HOST_NOSTR_RECEIPTS?.trim() ?? "";
  if (
    rawReceipts !== "" &&
    rawReceipts !== "1" &&
    rawReceipts !== "0" &&
    rawReceipts !== "true" &&
    rawReceipts !== "false"
  ) {
    throw new Error("BUZZ_GAME_HOST_NOSTR_RECEIPTS must be 1/true or 0/false");
  }
  const nostrReceipts = rawReceipts === "1" || rawReceipts === "true";
  if (nostrReceipts && (!offer || !roomsUrl)) {
    throw new Error(
      "BUZZ_GAME_HOST_NOSTR_RELAY, BUZZ_GAME_HOST_NOSTR_KEY and BUZZ_GAME_ROOMS_URL are required when BUZZ_GAME_HOST_NOSTR_RECEIPTS is on",
    );
  }
  return {
    hostId,
    hostName: name,
    hostKind,
    region,
    capacity,
    listen,
    dataDir,
    ...(contentUrl ? { contentUrl } : {}),
    packages,
    ...(roomsUrl ? { roomsUrl } : {}),
    ...(hostToken ? { hostToken } : {}),
    ...(payout ? { payout } : {}),
    ...(gatewayUrl ? { gatewayUrl } : {}),
    ...(tunnelToken ? { tunnelToken } : {}),
    publicUrl,
    ...(matchPublicKey ? { matchPublicKey } : {}),
    ...(offer
      ? { offerRelayUrl: offer.relayUrl, offerSecretKey: offer.secretKey }
      : {}),
    autoHost,
    autoLimit,
    nostrReceipts,
    isolation,
  };
}
