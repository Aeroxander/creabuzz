import { timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";

/** Limits for one tunnel and one host. Everything the gateway buffers is bounded by one of these. */
export const MAX_TUNNEL_MESSAGE_BYTES = 8 * 1024 * 1024;
export const MAX_HTTP_HEADER_BYTES = 64 * 1024;
export const HOST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type HeaderRecord = Record<string, string>;

export interface TunnelHttpRequest {
  type: "http";
  id: string;
  method: string;
  path: string;
  headers: HeaderRecord;
  body: string;
}

export interface TunnelHttpResponse {
  type: "httpResponse";
  id: string;
  status: number;
  headers: HeaderRecord;
  body: string;
}

export interface TunnelWsOpen {
  type: "wsOpen";
  id: string;
  path: string;
  headers: HeaderRecord;
}

export interface TunnelWsData {
  type: "wsData";
  id: string;
  data: string;
}

export interface TunnelWsClose {
  type: "wsClose";
  id: string;
}

export type GatewayTunnelMessage =
  | TunnelHttpRequest
  | TunnelWsOpen
  | TunnelWsData
  | TunnelWsClose;

export type HostTunnelMessage =
  | TunnelHttpResponse
  | TunnelWsData
  | TunnelWsClose;

export interface ParsedHostPath {
  hostId: string;
  /** The host-local path, starting with `/`, with the query string preserved. */
  path: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isHostId(value: string): boolean {
  return HOST_ID_PATTERN.test(value);
}

/**
 * Split `/h/<hostId>/<rest>?<query>` into the host id and the path the host should see. Returns null for a malformed
 * path. The remainder is never interpreted as a URL; a host cannot be asked to fetch anything.
 */
export function parseHostPath(rawUrl: string): ParsedHostPath | null {
  if (!rawUrl.startsWith("/h/")) return null;
  const queryAt = rawUrl.indexOf("?");
  const pathOnly = queryAt === -1 ? rawUrl : rawUrl.slice(0, queryAt);
  const query = queryAt === -1 ? "" : rawUrl.slice(queryAt);
  const remainder = pathOnly.slice("/h/".length);
  const slashAt = remainder.indexOf("/");
  const rawHost = slashAt === -1 ? remainder : remainder.slice(0, slashAt);
  let hostId: string;
  try {
    hostId = decodeURIComponent(rawHost);
  } catch {
    return null;
  }
  if (!isHostId(hostId)) return null;
  const path =
    slashAt === -1 ? `/${query}` : `${remainder.slice(slashAt)}${query}`;
  // A path beginning with // would be treated as a scheme-relative URL by some local HTTP clients; never forward it.
  if (path.startsWith("//")) return null;
  return { hostId, path };
}

/** Headers that must not cross the tunnel hop. A host must not see the gateway's connection state or framing. */
const DROP_HEADERS = new Set([
  "connection",
  "upgrade",
  "transfer-encoding",
  "keep-alive",
  "proxy-connection",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "host",
  "content-length",
]);

const DROP_WS_HANDSHAKE_HEADERS = new Set([
  ...DROP_HEADERS,
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-extensions",
  "sec-websocket-protocol",
  "sec-websocket-accept",
]);

function joinHeaderValue(value: string[]): string {
  return value.join(", ");
}

function copyEndToEndHeaders(
  source: IncomingHttpHeaders | Record<string, unknown>,
  dropped: ReadonlySet<string>,
): HeaderRecord {
  const out: HeaderRecord = {};
  for (const [name, value] of Object.entries(source)) {
    const lower = name.toLowerCase();
    if (dropped.has(lower) || value === undefined) continue;
    if (typeof value === "string") out[lower] = value;
    else if (
      Array.isArray(value) &&
      value.every((item) => typeof item === "string")
    ) {
      out[lower] = joinHeaderValue(value as string[]);
    }
  }
  return out;
}

/** End-to-end HTTP headers for a host-local request; hop-by-hop and local-framing headers are dropped. */
export function forwardRequestHeaders(
  headers: IncomingHttpHeaders,
): HeaderRecord {
  return copyEndToEndHeaders(headers, DROP_HEADERS);
}

/** Headers for the host's local WebSocket connection, without the client→gateway handshake fields. */
export function forwardWsHeaders(headers: IncomingHttpHeaders): HeaderRecord {
  return copyEndToEndHeaders(headers, DROP_WS_HANDSHAKE_HEADERS);
}

/** Add the proxy headers a local server may use to know where the request came from. */
export function addForwardedHeaders(
  headers: HeaderRecord,
  source: IncomingMessage,
): HeaderRecord {
  const existingProto = headers["x-forwarded-proto"];
  const forwarded: HeaderRecord = { ...headers };
  if (!forwarded["x-forwarded-proto"]) {
    forwarded["x-forwarded-proto"] = (source.socket as { encrypted?: boolean })
      .encrypted
      ? "https"
      : "http";
  }
  if (source.headers.host && !forwarded["x-forwarded-host"]) {
    forwarded["x-forwarded-host"] = source.headers.host;
  }
  const remote = source.socket.remoteAddress;
  if (remote && !forwarded["x-forwarded-for"]) {
    forwarded["x-forwarded-for"] = remote;
  }
  if (existingProto) forwarded["x-forwarded-proto"] = existingProto;
  return forwarded;
}

/** Sensible headers for a host response; framing headers are recomputed by the gateway. */
export function responseHeadersFromHost(headers: HeaderRecord): HeaderRecord {
  const out: HeaderRecord = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (DROP_HEADERS.has(lower)) continue;
    out[lower] = value;
  }
  return out;
}

/** Headers for a host response relayed from a local server (used by test hosts and host agents). */
export function collectNodeResponseHeaders(
  headers: IncomingHttpHeaders,
): HeaderRecord {
  return copyEndToEndHeaders(headers, DROP_HEADERS);
}

export function encodeBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

export type DecodeResult =
  | { ok: true; bytes: Buffer }
  | { ok: false; reason: "malformed" | "too_large" };

/** Decode standard base64 with an upper bound checked before allocating the decoded body. */
export function decodeBase64(value: unknown, maxBytes: number): DecodeResult {
  if (typeof value !== "string") return { ok: false, reason: "malformed" };
  // Reject anything that is not canonical standard base64 before handing it to the lenient Buffer decoder.
  if (value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    return { ok: false, reason: "malformed" };
  }
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const estimated = (value.length / 4) * 3 - padding;
  if (estimated > maxBytes) return { ok: false, reason: "too_large" };
  const bytes = Buffer.from(value, "base64");
  if (bytes.length > maxBytes) return { ok: false, reason: "too_large" };
  return { ok: true, bytes };
}

export function tokenFromRequest(
  request: IncomingMessage,
  url: URL,
): string | undefined {
  const queryToken = url.searchParams.get("token");
  if (queryToken) return queryToken;
  const header = request.headers["x-tunnel-token"] ?? request.headers.token;
  if (typeof header === "string" && header !== "") return header;
  const authorization = request.headers.authorization;
  if (typeof authorization === "string") {
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    if (match?.[1]) return match[1];
  }
  return undefined;
}

/** Constant-time comparison for the optional shared tunnel secret. */
export function tokenMatches(
  expected: string,
  candidate: string | undefined,
): boolean {
  if (candidate === undefined) return false;
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(candidate, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
