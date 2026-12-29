/**
 * Minimal fetch surface used by the browser SDK. It is structurally satisfied
 * by the browser's built-in `fetch`, so callers can inject a mock in tests or
 * wrap a host-specific transport without the package importing any Node API.
 */
export interface HttpResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export interface FetchInitLike {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  cache?: RequestCache;
}

export type FetchLike = (url: string, init?: FetchInitLike) => Promise<HttpResponseLike>;

/** The platform `fetch`; throws only when it is actually used and unavailable. */
export function defaultFetch(url: string, init?: FetchInitLike): Promise<HttpResponseLike> {
  if (typeof globalThis.fetch !== "function") {
    return Promise.reject(new Error("game-client: no fetch implementation is available"));
  }
  return globalThis.fetch(url, init);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Strip whitespace and trailing slashes so `${hostUrl}/worlds` never doubles a slash. */
export function normalizeHostUrl(hostUrl: string): string {
  const normalized = typeof hostUrl === "string" ? hostUrl.trim().replace(/\/+$/, "") : "";
  if (normalized.length === 0) throw new Error("game-client: hostUrl must be a non-empty string");
  return normalized;
}

export interface JsonPostResult {
  response: HttpResponseLike;
  payload: unknown;
}

/** POST a JSON body and parse the JSON response, mirroring the host's HTTP surface. */
export async function postJson(fetchImpl: FetchLike, url: string, body: unknown): Promise<JsonPostResult> {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload: unknown = await response.json();
  return { response, payload };
}

/** Human-readable failure text for a JSON object response, when the host supplied one. */
export function responseError(payload: unknown, fallback: string): string {
  if (isRecord(payload)) {
    if (typeof payload.error === "string" && payload.error.length > 0) return payload.error;
    if (typeof payload.reason === "string" && payload.reason.length > 0) return payload.reason;
  }
  return fallback;
}

/** Unix seconds from an optional clock (number or function); defaults to the wall clock. */
export function nowSeconds(clock?: number | (() => number)): number {
  const value = typeof clock === "function" ? clock() : clock ?? Date.now() / 1000;
  return Math.floor(value);
}
